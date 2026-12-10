import { Buffer } from "node:buffer";
import * as nodemailer from "npm:nodemailer@6.9.8";
import { requireCompanyStaff, getCorsHeaders } from "../_shared/auth.ts";

// Polyfill Buffer for nodemailer running in Deno
(globalThis as any).Buffer = Buffer;

function getPublicAppUrl(
  req?: Request,
  company?: {
    custom_domain?: string | null;
    domain_verified?: boolean | null;
    slug?: string | null;
  } | null,
  bodyUrl?: string | null
): string {
  const isLocalOrInternal = (url: string | null | undefined): boolean => {
    if (!url) return true;
    const lower = url.toLowerCase().trim();
    return (
      lower.includes('localhost') ||
      lower.includes('127.0.0.1') ||
      lower.includes('0.0.0.0') ||
      lower.startsWith('capacitor://') ||
      lower.startsWith('ionic://') ||
      lower.startsWith('file://')
    );
  };

  const sanitizeUrl = (url: string): string => {
    let clean = url.trim().replace(/\/+$/, '');
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
      clean = `https://${clean}`;
    }
    return clean;
  };

  if (bodyUrl && !isLocalOrInternal(bodyUrl)) {
    return sanitizeUrl(bodyUrl);
  }

  const origin = req?.headers.get('origin');
  if (origin && !isLocalOrInternal(origin)) {
    return sanitizeUrl(origin);
  }

  const referer = req?.headers.get('referer');
  if (referer && !isLocalOrInternal(referer)) {
    try {
      const refUrl = new URL(referer);
      if (!isLocalOrInternal(refUrl.origin)) {
        return sanitizeUrl(refUrl.origin);
      }
    } catch {
      // ignore
    }
  }

  const envUrl = (globalThis as any).Deno?.env?.get('APP_URL') ||
    (globalThis as any).Deno?.env?.get('PUBLIC_APP_URL') ||
    (globalThis as any).Deno?.env?.get('SITE_URL');
  if (envUrl && !isLocalOrInternal(envUrl)) {
    return sanitizeUrl(envUrl);
  }

  if (company?.custom_domain && company?.domain_verified && !isLocalOrInternal(company.custom_domain)) {
    return sanitizeUrl(company.custom_domain);
  }

  return 'https://fastesthr.com';
}

function extractGoogleDriveFileId(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith('gdrive:')) {
    const id = trimmed.slice('gdrive:'.length).trim();
    return id || null;
  }
  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch?.[1]) return fileMatch[1];
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (queryMatch?.[1]) return queryMatch[1];
  return null;
}

function normalizeOfferStoragePath(rawPath: string, companyId: string): string {
  let candidate = rawPath.trim();

  // Extract relative object key if a full Supabase Storage URL was passed
  const storageUrlMatch = candidate.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/offer_letters\/([^?#]+)/i);
  if (storageUrlMatch?.[1]) {
    candidate = storageUrlMatch[1];
  } else {
    candidate = candidate.split('?')[0].split('#')[0];
  }

  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    // Keep original string if malformed percent-encoding
  }

  candidate = candidate.replace(/^\/+/, '').replace(/\/{2,}/g, '/');
  if (candidate.startsWith('offer_letters/')) {
    candidate = candidate.slice('offer_letters/'.length);
  }

  const segments = candidate.split('/');
  const hasTraversal = segments.some((seg) => !seg || seg === '.' || seg === '..');
  if (hasTraversal || !candidate.startsWith(`${companyId}/`)) {
    throw new Error('Forbidden: Storage file path does not belong to this company');
  }

  return candidate;
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const {
      candidate_id,
      job_id,
      company_id,
      offer_data,
      html_content,
      pdf_path,
      offer_number,
      template_id,
      is_predefined_html,
      app_url
    } = await req.json();

    if (!candidate_id || !job_id || !company_id || !pdf_path || !html_content) {
      throw new Error('Missing required fields');
    }

    // 0. Authenticate caller and enforce tenant authorization
    const { adminClient: supabaseClient } = await requireCompanyStaff(req, company_id, [
      'super_admin',
      'company_admin',
      'hr_manager',
      'recruiter',
    ]);

    // 1. Fetch company settings
    const { data: company, error: companyError } = await supabaseClient
      .from('companies')
      .select('*')
      .eq('id', company_id)
      .single();

    if (companyError || !company) {
      throw new Error(`Company not found: ${companyError?.message}`);
    }

    if (!company.smtp_host || !company.smtp_user || !company.smtp_pass) {
      throw new Error(`SMTP is not configured for this company. Please set it up in Company Settings.`);
    }

    // 2. Fetch candidate & job for email, verifying tenant isolation
    const { data: candidate, error: candidateError } = await supabaseClient
      .from('candidates')
      .select('full_name, email, company_id')
      .eq('id', candidate_id)
      .single();

    if (candidateError || !candidate || (candidate.company_id && candidate.company_id !== company_id)) {
      throw new Error('Candidate not found or does not belong to this company');
    }

    const { data: job, error: jobError } = await supabaseClient
      .from('jobs')
      .select('title, company_id')
      .eq('id', job_id)
      .single();

    if (jobError || !job || (job.company_id && job.company_id !== company_id)) {
      throw new Error('Job not found or does not belong to this company');
    }

    // 3. Save to candidate_offers (sanitized to prevent base64 bloat)
    const cleanedHtml = html_content
      ? html_content
        .replace(/data:image\/png;base64,[A-Za-z0-9+/=]{195000,}/g, '/templates/offer-letterhead-fulltime.png')
        .replace(/data:image\/png;base64,[A-Za-z0-9+/=]{190000,}/g, '/templates/offer-letterhead-parttime.png')
      : html_content;

    const cleanPdfPath = String(pdf_path || '').trim();
    const isGoogleDrivePath = cleanPdfPath.startsWith('gdrive:') || cleanPdfPath.includes('drive.google.com');
    const canonicalPdfPath = isGoogleDrivePath
      ? cleanPdfPath
      : normalizeOfferStoragePath(cleanPdfPath, company_id);

    const { data: savedOffer, error: saveError } = await supabaseClient
      .from('candidate_offers')
      .insert({
        company_id,
        candidate_id,
        job_id,
        template_id: template_id || null,
        offer_number: offer_number,
        joining_date: offer_data?.joiningDate,
        payout: offer_data?.payout,
        custom_variable_values: offer_data?.custom_variable_values || {},
        html_content: cleanedHtml,
        pdf_url: canonicalPdfPath,
        is_predefined_html: is_predefined_html || false
      })
      .select()
      .single();

    if (saveError) {
      throw new Error(`Failed to save offer: ${saveError.message}`);
    }

    // 4. Download PDF from Storage to attach
    let pdfBuffer: ArrayBuffer;

    if (isGoogleDrivePath) {
      // Extract Google Drive File ID
      const driveMatch = extractGoogleDriveFileId(cleanPdfPath);
      if (!driveMatch) {
        throw new Error('Invalid Google Drive file path: could not extract file ID');
      }

      console.log(`Downloading PDF from Google Drive: ${driveMatch}`);
      // Fetch company storage integration to get access token (and refresh if expired)
      const { data: storageConfig } = await supabaseClient
        .from('company_storage_integrations')
        .select('*')
        .eq('company_id', company_id)
        .maybeSingle();

      let token = storageConfig?.access_token;
      const expiry = storageConfig?.token_expires_at ? new Date(storageConfig.token_expires_at).getTime() : 0;
      const isExpired = !token || expiry <= (Date.now() + 60 * 1000);

      if (isExpired && storageConfig?.refresh_token) {
        console.log('Refreshing Google Drive token in send-offer-letter...');
        const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: storageConfig.client_id || Deno.env.get("GOOGLE_CLIENT_ID") || "1033874890501-66h08rultd6tho444rdmj1l71kccfp8k.apps.googleusercontent.com",
            client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET") || "",
            refresh_token: storageConfig.refresh_token,
            grant_type: 'refresh_token',
          }),
        });

        if (refreshRes.ok) {
          const rData = await refreshRes.json();
          token = rData.access_token;
          await supabaseClient
            .from('company_storage_integrations')
            .update({
              access_token: token,
              token_expires_at: new Date(Date.now() + (rData.expires_in || 3599) * 1000).toISOString(),
            })
            .eq('company_id', company_id);
        }
      }

      if (!token) {
        throw new Error('Google Drive access token is missing or expired. Please reconnect Google Drive in Storage Settings.');
      }

      const driveRes = await fetch(`https://www.googleapis.com/drive/v3/files/${driveMatch}?alt=media`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!driveRes.ok) {
        throw new Error(`Failed to download offer letter PDF from Google Drive (${driveRes.status}): ${driveRes.statusText}`);
      }
      pdfBuffer = await driveRes.arrayBuffer();
    } else {
      console.log(`Downloading PDF from offer_letters bucket: ${canonicalPdfPath}`);
      const { data: pdfBlob, error: downloadError } = await supabaseClient
        .storage
        .from('offer_letters')
        .download(canonicalPdfPath);

      if (downloadError || !pdfBlob) {
        throw new Error(`Failed to download PDF attachment: ${downloadError?.message || 'File path does not exist in storage'}`);
      }
      pdfBuffer = await pdfBlob.arrayBuffer();
    }

    // 4.5 Fetch template for email subject/body
    let templateEmailSubject: string | null = null;
    let templateEmailBody: string | null = null;
    if (template_id) {
      const { data: tmpl } = await supabaseClient
        .from('offer_templates')
        .select('email_subject, email_body')
        .eq('id', template_id)
        .single();
      if (tmpl) {
        templateEmailSubject = tmpl.email_subject;
        templateEmailBody = tmpl.email_body;
      }
    }

    const formattedDate = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const payoutNum = typeof offer_data?.payout === 'string'
      ? parseFloat(offer_data.payout.replace(/[^0-9.-]+/g, ""))
      : offer_data?.payout;

    const formattedPayout = (payoutNum || 0).toLocaleString('en-US', {
      style: 'currency',
      currency: company.currency || 'USD'
    });

    const appUrl = getPublicAppUrl(req, company, app_url);
    const publicUrl = `${appUrl}/offer/${savedOffer.token}`;

    const formatDateString = (dateStr: string) => {
      if (!dateStr) return '';
      const parts = dateStr.trim().split('-');
      if (parts.length === 3) {
        const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
      }
      return dateStr;
    };

    const formattedJoiningDate = formatDateString(offer_data?.joiningDate);

    // Replace variables in template subject/body
    const replaceVars = (text: string) => {
      let result = text
        // Unified variants (Case-insensitive)
        .replace(/\{\{Name\}\}/gi, candidate.full_name)
        .replace(/\{\{Designation\}\}/gi, job.title)
        .replace(/\{\{Offer Number\}\}/gi, offer_number || '')
        .replace(/\{\{Joined Date\}\}/gi, formattedJoiningDate || '')
        .replace(/\{\{Payout\}\}/gi, formattedPayout || '')
        .replace(/\{\{Offer Link\}\}/gi, publicUrl)
        .replace(/\{\{Today\}\}/gi, formattedDate)
        // Legacy variants
        .replace(/\{\{candidate_name\}\}/gi, candidate.full_name)
        .replace(/\{\{job_title\}\}/gi, job.title)
        .replace(/\{\{offer_number\}\}/gi, offer_number || '')
        .replace(/\{\{offer_link\}\}/gi, publicUrl)
        .replace(/\{\{first_name\}\}/gi, candidate.full_name.split(' ')[0]);

      // Replace custom variables
      if (offer_data?.custom_variable_values) {
        for (const [key, value] of Object.entries(offer_data.custom_variable_values)) {
          // Escape special regex characters in the key
          const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const customRegex = new RegExp(`\\{\\{${escapedKey}\\}\\}`, 'gi');
          result = result.replace(customRegex, value as string);
        }
      }
      return result;
    };

    const emailSubject = templateEmailSubject
      ? replaceVars(templateEmailSubject)
      : `Offer of Employment - ${job.title}`;

    let emailHtml: string;
    if (templateEmailBody) {
      // Convert plain text body to HTML (preserve newlines)
      const bodyHtml = replaceVars(templateEmailBody)
        .split('\n')
        .map((line: string) => line.trim() === '' ? '<br/>' : `<p style="margin:0 0 8px 0">${line}</p>`)
        .join('\n');
      emailHtml = `<div style="font-family: sans-serif; line-height: 1.6;">${bodyHtml}</div>`;
    } else {
      emailHtml = `
        <div style="font-family: sans-serif; line-height: 1.6;">
          <h2>Congratulations ${candidate.full_name.split(' ')[0]}!</h2>
          <p>We are excited to offer you the position of <strong>${job.title}</strong> at ${company.name}.</p>
          <p>Please find your official offer letter attached to this email as a PDF document.</p>
          <p>You can also view and accept your offer online by clicking the button below:</p>
          <div style="margin: 2rem 0;">
            <a href="${publicUrl}" style="background-color: #7c3aed; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; font-weight: bold; display: inline-block;">View Offer Online</a>
          </div>
          <p>If you have any questions, feel free to reply to this email.</p>
          <p>Best regards,<br/>The Hiring Team</p>
        </div>
      `;
    }

    // 6. Send Email using nodemailer
    const transporter = nodemailer.createTransport({
      host: company.smtp_host,
      port: parseInt(company.smtp_port),
      secure: parseInt(company.smtp_port) === 465,
      auth: {
        user: company.smtp_user,
        pass: company.smtp_pass,
      },
    });

    await transporter.sendMail({
      from: `"${company.smtp_from_name || 'HR'}" <${company.smtp_from_email || company.smtp_user}>`,
      to: candidate.email,
      subject: emailSubject,
      html: emailHtml,
      attachments: [
        {
          filename: `Offer-${candidate.full_name.replace(/\s+/g, '-')}.pdf`,
          content: Buffer.from(pdfBuffer),
          contentType: 'application/pdf'
        }
      ]
    });


    return new Response(JSON.stringify({ success: true, offer_id: savedOffer.id }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      status: 200,
    });
  } catch (error: any) {
    console.error('Offer Letter Error:', error.message, error.stack);
    return new Response(JSON.stringify({ error: error.message, stack: error.stack }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
