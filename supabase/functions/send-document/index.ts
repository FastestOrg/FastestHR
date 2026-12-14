import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import * as nodemailer from "npm:nodemailer@6.9.8";
import { Buffer } from "node:buffer";

(globalThis as any).Buffer = Buffer;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const DEFAULT_GOOGLE_CLIENT_ID = "1033874890501-66h08rultd6tho444rdmj1l71kccfp8k.apps.googleusercontent.com";

function isGoogleDrivePath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  return trimmed.startsWith('gdrive:') || trimmed.includes('drive.google.com');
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

async function refreshGoogleDriveToken(
  supabaseClient: any,
  companyId: string,
  storageConfig: any
): Promise<string | null> {
  if (!storageConfig?.refresh_token) return null;

  const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: storageConfig.client_id || Deno.env.get("GOOGLE_CLIENT_ID") || DEFAULT_GOOGLE_CLIENT_ID,
      client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET") || "",
      refresh_token: storageConfig.refresh_token,
      grant_type: 'refresh_token',
    }),
  });

  if (!refreshRes.ok) {
    console.error('Failed to refresh Google Drive token:', refreshRes.status, await refreshRes.text());
    return null;
  }

  const rData = await refreshRes.json();
  const newToken = rData.access_token;
  if (newToken) {
    await supabaseClient
      .from('company_storage_integrations')
      .update({
        access_token: newToken,
        token_expires_at: new Date(Date.now() + (rData.expires_in || 3599) * 1000).toISOString(),
      })
      .eq('company_id', companyId);
  }
  return newToken || null;
}

async function downloadAttachmentPdf(
  supabaseClient: any,
  companyId: string,
  rawPath: string,
  filename: string
): Promise<{ filename: string; content: Uint8Array; contentType: string }> {
  const cleanPath = String(rawPath || '').trim();
  if (!cleanPath) {
    throw new Error('Attachment path is empty');
  }

  if (isGoogleDrivePath(cleanPath)) {
    const fileId = extractGoogleDriveFileId(cleanPath);
    if (!fileId) {
      throw new Error('Invalid Google Drive file path: could not extract file ID');
    }

    const { data: storageConfig } = await supabaseClient
      .from('company_storage_integrations')
      .select('*')
      .eq('company_id', companyId)
      .maybeSingle();

    let token = storageConfig?.access_token as string | null | undefined;
    const expiry = storageConfig?.token_expires_at ? new Date(storageConfig.token_expires_at).getTime() : 0;
    const isExpired = !token || expiry <= (Date.now() + 60 * 1000);

    if (isExpired && storageConfig?.refresh_token) {
      token = await refreshGoogleDriveToken(supabaseClient, companyId, storageConfig);
    }

    if (!token) {
      throw new Error('Google Drive access token is missing or expired. Please reconnect Google Drive in Storage Settings.');
    }

    let driveRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (driveRes.status === 401 && storageConfig?.refresh_token) {
      const refreshed = await refreshGoogleDriveToken(supabaseClient, companyId, storageConfig);
      if (refreshed) {
        driveRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
          headers: { Authorization: `Bearer ${refreshed}` },
        });
      }
    }

    if (!driveRes.ok) {
      throw new Error(`Failed to download PDF from Google Drive (${driveRes.status}): ${driveRes.statusText}`);
    }

    const buffer = await driveRes.arrayBuffer();
    return {
      filename,
      content: new Uint8Array(buffer),
      contentType: 'application/pdf',
    };
  }

  // Supabase Storage fallback
  const storagePath = cleanPath.replace(/^\/+/, '').replace(/^senddesk-documents\//, '');
  const { data: blob, error: dlErr } = await supabaseClient
    .storage
    .from('senddesk-documents')
    .download(storagePath);

  if (dlErr || !blob) {
    throw new Error(`Failed to download PDF attachment: ${dlErr?.message || 'File not found in storage'}`);
  }

  const buffer = await blob.arrayBuffer();
  return {
    filename,
    content: new Uint8Array(buffer),
    contentType: 'application/pdf',
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const body = await req.json();

    // ── Handle scheduled email processing (called by pg_cron) ──
    if (body.process_scheduled) {
      const { data: pendingEmails, error } = await supabaseClient
        .from('senddesk_emails')
        .select('*')
        .eq('status', 'scheduled')
        .lte('scheduled_at', new Date().toISOString())
        .limit(10);

      if (error) throw error;
      if (!pendingEmails || pendingEmails.length === 0) {
        return new Response(JSON.stringify({ message: 'No scheduled emails to process' }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const results = [];
      for (const email of pendingEmails) {
        try {
          const { data: company } = await supabaseClient
            .from('companies')
            .select('*')
            .eq('id', email.company_id)
            .single();

          if (!company?.smtp_host) {
            await supabaseClient
              .from('senddesk_emails')
              .update({ status: 'failed', error_message: 'SMTP not configured' })
              .eq('id', email.id);
            continue;
          }

          const transporter = nodemailer.createTransport({
            host: company.smtp_host,
            port: parseInt(company.smtp_port),
            secure: parseInt(company.smtp_port) === 465,
            auth: { user: company.smtp_user, pass: company.smtp_pass },
          });

          // Build attachments
          const attachments = [];
          if (email.attachments && Array.isArray(email.attachments)) {
            for (const att of email.attachments) {
              if (!att?.path) continue;
              const attachment = await downloadAttachmentPdf(
                supabaseClient,
                email.company_id,
                att.path,
                att.filename || 'Document.pdf'
              );
              attachments.push(attachment);
            }
          }

          await transporter.sendMail({
            from: `"${company.smtp_from_name || 'HR'}" <${company.smtp_from_email || company.smtp_user}>`,
            to: email.recipient_email,
            subject: email.subject,
            html: email.body_html,
            attachments,
          });

          await supabaseClient
            .from('senddesk_emails')
            .update({ status: 'sent', sent_at: new Date().toISOString() })
            .eq('id', email.id);

          results.push({ id: email.id, status: 'sent' });
        } catch (e: any) {
          await supabaseClient
            .from('senddesk_emails')
            .update({ status: 'failed', error_message: e.message })
            .eq('id', email.id);
          results.push({ id: email.id, status: 'failed', error: e.message });
        }
      }

      return new Response(JSON.stringify({ results }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // ── Handle direct email sending ──
    const {
      company_id,
      recipients, // Array of { email, name, employee_id?, document_id?, pdf_path?, filename? }
      subject,
      body_html,
      scheduled_at,
      created_by,
    } = body;

    if (!company_id || !recipients || !subject || !body_html) {
      throw new Error('Missing required fields: company_id, recipients, subject, body_html');
    }

    const { data: company, error: companyError } = await supabaseClient
      .from('companies')
      .select('*')
      .eq('id', company_id)
      .single();

    if (companyError || !company) throw new Error('Company not found');

    // If scheduling for later, just save the records
    if (scheduled_at && new Date(scheduled_at) > new Date()) {
      const emailRecords = recipients.map((r: any) => ({
        company_id,
        document_id: r.document_id || null,
        recipient_email: r.email,
        recipient_name: r.name || null,
        employee_id: r.employee_id || null,
        subject,
        body_html,
        attachments: r.pdf_path ? [{ filename: r.filename || 'Document.pdf', path: r.pdf_path }] : [],
        status: 'scheduled',
        scheduled_at,
        created_by: created_by || null,
      }));

      const { data: saved, error: saveErr } = await supabaseClient
        .from('senddesk_emails')
        .insert(emailRecords)
        .select();

      if (saveErr) throw saveErr;

      return new Response(JSON.stringify({ success: true, scheduled: saved?.length || 0 }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Send immediately
    if (!company.smtp_host) throw new Error('SMTP not configured. Go to Settings to configure email.');

    const transporter = nodemailer.createTransport({
      host: company.smtp_host,
      port: parseInt(company.smtp_port),
      secure: parseInt(company.smtp_port) === 465,
      auth: { user: company.smtp_user, pass: company.smtp_pass },
    });

    const results = [];
    for (const recipient of recipients) {
      try {
        let pdfPath = recipient.pdf_path as string | undefined;
        if (!pdfPath && recipient.document_id) {
          const { data: docRow } = await supabaseClient
            .from('senddesk_documents')
            .select('pdf_url')
            .eq('id', recipient.document_id)
            .maybeSingle();
          pdfPath = docRow?.pdf_url || undefined;
        }

        const attachments = [];
        if (pdfPath) {
          const attachment = await downloadAttachmentPdf(
            supabaseClient,
            company_id,
            pdfPath,
            recipient.filename || 'Document.pdf'
          );
          attachments.push(attachment);
        }

        await transporter.sendMail({
          from: `"${company.smtp_from_name || 'HR'}" <${company.smtp_from_email || company.smtp_user}>`,
          to: recipient.email,
          subject,
          html: body_html,
          attachments,
        });

        // Save to history
        const { data: saved } = await supabaseClient
          .from('senddesk_emails')
          .insert({
            company_id,
            document_id: recipient.document_id || null,
            recipient_email: recipient.email,
            recipient_name: recipient.name || null,
            employee_id: recipient.employee_id || null,
            subject,
            body_html,
            attachments: pdfPath ? [{ filename: recipient.filename || 'Document.pdf', path: pdfPath }] : [],
            status: 'sent',
            sent_at: new Date().toISOString(),
            created_by: created_by || null,
          })
          .select()
          .single();

        results.push({ email: recipient.email, status: 'sent', id: saved?.id });
      } catch (e: any) {
        // Save failed attempt
        await supabaseClient
          .from('senddesk_emails')
          .insert({
            company_id,
            document_id: recipient.document_id || null,
            recipient_email: recipient.email,
            recipient_name: recipient.name || null,
            employee_id: recipient.employee_id || null,
            subject,
            body_html,
            status: 'failed',
            error_message: e.message,
            created_by: created_by || null,
          });
        results.push({ email: recipient.email, status: 'failed', error: e.message });
      }
    }

    return new Response(JSON.stringify({ success: true, results }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error: any) {
    console.error('SendDesk Error:', error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
