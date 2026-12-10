import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { getCorsHeaders } from "../_shared/auth.ts";

const DEFAULT_GOOGLE_CLIENT_ID = "1033874890501-66h08rultd6tho444rdmj1l71kccfp8k.apps.googleusercontent.com";
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") || DEFAULT_GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") || "";

interface PendingItem {
  row_id: string;
  table_name: string;
  column_name: string;
  category: string;
  bucket: string;
  object_name: string;
  file_name: string;
  size_bytes: number;
}

async function getValidAccessToken(supabaseClient: any, config: any): Promise<string> {
  const now = Date.now();
  const expiry = config.token_expires_at ? new Date(config.token_expires_at).getTime() : 0;
  if (config.access_token && expiry > now + 5 * 60 * 1000) {
    return config.access_token;
  }

  if (!config.refresh_token) {
    throw new Error("Google Drive refresh_token is missing. Re-connect in Storage Settings.");
  }

  const refreshRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.client_id || GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: config.refresh_token,
      grant_type: "refresh_token",
    }),
  });

  if (!refreshRes.ok) {
    const errText = await refreshRes.text();
    throw new Error(`Google OAuth refresh failed: ${errText}`);
  }

  const refreshData = await refreshRes.json();
  const newAccessToken = refreshData.access_token;
  const expiresIn = refreshData.expires_in || 3599;
  const newExpiryDate = new Date(Date.now() + expiresIn * 1000).toISOString();

  await supabaseClient
    .from("company_storage_integrations")
    .update({
      access_token: newAccessToken,
      token_expires_at: newExpiryDate,
      status: "connected",
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq("company_id", config.company_id);

  return newAccessToken;
}

async function uploadToGoogleDrive(
  accessToken: string,
  fileBlob: Blob,
  fileName: string,
  mimeType: string,
  folderId: string
): Promise<{ id: string; size?: number }> {
  const metadata = {
    name: fileName,
    parents: [folderId],
    mimeType,
  };

  const boundary = `----FastestHRBoundary${crypto.randomUUID().replace(/-/g, "")}`;
  const metadataPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;
  const closingPart = `\r\n--${boundary}--`;

  const fileBytes = new Uint8Array(await fileBlob.arrayBuffer());
  const encoder = new TextEncoder();
  const headBytes = encoder.encode(metadataPart);
  const tailBytes = encoder.encode(closingPart);

  const body = new Uint8Array(headBytes.length + fileBytes.length + tailBytes.length);
  body.set(headBytes, 0);
  body.set(fileBytes, headBytes.length);
  body.set(tailBytes, headBytes.length + fileBytes.length);

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Drive upload failed (${res.status}): ${errText}`);
  }

  return await res.json();
}

async function deleteFromGoogleDrive(accessToken: string, fileId: string) {
  await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => {});
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing Supabase env vars" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    // Require service_role Bearer token OR valid x-migration-token from Vault (for pg_cron)
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const cronHeader = (req.headers.get("x-migration-token") || "").trim();

    let authorized = Boolean(token && token === serviceRoleKey);
    if (!authorized && cronHeader) {
      const { data: expectedToken } = await supabaseClient.rpc("get_migration_cron_token");
      if (expectedToken && cronHeader === expectedToken) {
        authorized = true;
      }
    }

    if (!authorized) {
      return new Response(
        JSON.stringify({ success: false, error: "Unauthorized: service_role or valid x-migration-token required" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = body.action || "migrate_batch";
    const companyId = body.company_id || "15f1dd72-1f8e-4609-92ec-7801e3997dc7";
    const batchSize = Math.min(Math.max(Number(body.batch_size) || 12, 1), 30);

    // ─── ACTION: Cleanup orphaned offer_letters not referenced in candidate_offers ───
    if (action === "cleanup_orphans") {
      const { data: orphanRows, error: orphanErr } = await supabaseClient.rpc(
        "get_orphaned_offer_letter_objects",
        { p_company_id: companyId, p_limit: 200 }
      );
      if (orphanErr) {
        throw new Error(`Failed to list orphans: ${orphanErr.message}`);
      }

      const paths = (orphanRows || []).map((r: any) => r.object_name);
      if (paths.length === 0) {
        return new Response(
          JSON.stringify({ success: true, deleted: 0, remaining: false }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { error: delErr } = await supabaseClient.storage.from("offer_letters").remove(paths);
      if (delErr) {
        throw new Error(`Storage remove error: ${delErr.message}`);
      }

      return new Response(
        JSON.stringify({ success: true, deleted: paths.length }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // ─── ACTION: Migrate a batch of pending files to Google Drive ───
    const { data: config, error: cfgErr } = await supabaseClient
      .from("company_storage_integrations")
      .select("*")
      .eq("company_id", companyId)
      .maybeSingle();

    if (cfgErr || !config || !config.is_active || config.provider !== "google_drive" || !config.root_folder_id) {
      return new Response(
        JSON.stringify({ success: false, error: "Google Drive integration not active or missing root_folder_id" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const accessToken = await getValidAccessToken(supabaseClient, config);
    const subfolders = (config.subfolders || {}) as Record<string, any>;

    const { data: items, error: rpcErr } = await supabaseClient.rpc(
      "get_pending_drive_migrations",
      { p_company_id: companyId, p_limit: batchSize }
    );

    if (rpcErr) {
      throw new Error(`RPC get_pending_drive_migrations failed: ${rpcErr.message}`);
    }

    const pendingItems = (items || []) as PendingItem[];
    if (pendingItems.length === 0) {
      return new Response(
        JSON.stringify({ success: true, migrated: 0, failed: 0, done: true }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let migrated = 0;
    let failed = 0;
    let bytesMoved = 0;
    const errors: Array<{ row_id: string; error: string }> = [];

    // Process with concurrency of 4 to stay fast and memory-safe
    const concurrency = 4;
    for (let i = 0; i < pendingItems.length; i += concurrency) {
      const chunk = pendingItems.slice(i, i + concurrency);
      await Promise.all(
        chunk.map(async (item) => {
          try {
            const { data: blob, error: dlErr } = await supabaseClient.storage
              .from(item.bucket)
              .download(item.object_name);

            if (dlErr || !blob) {
              throw new Error(`Download failed: ${dlErr?.message || "empty blob"}`);
            }

            const targetFolderId = subfolders[item.category]?.id || config.root_folder_id;
            const driveFile = await uploadToGoogleDrive(
              accessToken,
              blob,
              item.file_name,
              blob.type || "application/pdf",
              targetFolderId
            );

            const drivePath = `gdrive:${driveFile.id}`;
            const { error: updErr } = await supabaseClient
              .from(item.table_name)
              .update({ [item.column_name]: drivePath })
              .eq("id", item.row_id);

            if (updErr) {
              await deleteFromGoogleDrive(accessToken, driveFile.id);
              throw new Error(`DB update failed: ${updErr.message}`);
            }

            const { error: rmErr } = await supabaseClient.storage
              .from(item.bucket)
              .remove([item.object_name]);

            if (rmErr) {
              console.warn(`[Migrate] Removed warning for ${item.object_name}:`, rmErr.message);
            }

            migrated++;
            bytesMoved += item.size_bytes || blob.size || 0;
          } catch (err: any) {
            failed++;
            errors.push({ row_id: item.row_id, error: err?.message || String(err) });
          }
        })
      );
    }

    if (migrated > 0) {
      await supabaseClient
        .from("company_storage_integrations")
        .update({
          total_files_count: (config.total_files_count || 0) + migrated,
          total_bytes_stored: (config.total_bytes_stored || 0) + bytesMoved,
          last_synced_at: new Date().toISOString(),
        })
        .eq("company_id", companyId);
    }

    return new Response(
      JSON.stringify({
        success: true,
        migrated,
        failed,
        bytesMoved,
        done: false,
        errors: errors.slice(0, 5),
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[MigrateStorageToDrive] Unhandled error:", err);
    return new Response(
      JSON.stringify({ success: false, error: err?.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
