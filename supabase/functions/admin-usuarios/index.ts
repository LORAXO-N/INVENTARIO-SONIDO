// Edge Function «admin-usuarios»: crea, edita y elimina usuarios. Solo la puede usar el Maestro.
// La llave de servicio vive aquí (en el servidor de Supabase), nunca en la página.
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMINIO = "semillero.app";
const ROLES = ["usuario", "bodega", "it"];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Cifrado AES-GCM de la copia de la contraseña (para que el Maestro pueda verla)
async function llave() {
  const base = new TextEncoder().encode(Deno.env.get("CLAVE_CIFRADO") ?? "");
  if (base.length < 12) throw new Error("Falta el secreto CLAVE_CIFRADO (mínimo 12 caracteres)");
  return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", base), "AES-GCM", false, ["encrypt", "decrypt"]);
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function cifra(t: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await llave(), new TextEncoder().encode(t)));
  return b64(iv) + "." + b64(c);
}
async function descifra(s: string) {
  try {
    const [i, c] = s.split(".");
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(i) }, await llave(), unb64(c)));
  } catch (_) { return ""; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: { user } } = await admin.auth.getUser(token);
    if (!user) return json({ error: "Sesión inválida" }, 401);
    const { data: yo } = await admin.from("perfiles").select("rol").eq("id", user.id).maybeSingle();
    if (yo?.rol !== "maestro") return json({ error: "Solo el Maestro puede administrar usuarios" }, 403);

    // deno-lint-ignore no-explicit-any
    const b: any = await req.json();

    if (b.accion === "listar") {
      const { data: ps } = await admin.from("perfiles").select("id,nombre,rol").order("nombre");
      const { data: cs } = await admin.from("claves").select("id,pw");
      const mapa = new Map((cs ?? []).map((c) => [c.id, c.pw]));
      return json(await Promise.all((ps ?? []).map(async (p) => ({
        nombre: p.nombre, rol: p.rol, pw: mapa.has(p.id) ? await descifra(mapa.get(p.id)!) : "",
      }))));
    }

    if (b.accion === "crear") {
      const nombre = String(b.nombre ?? "").trim(), pw = String(b.pw ?? ""), rol = b.rol;
      if (!/^[A-Za-z0-9._-]{2,40}$/.test(nombre)) return json({ error: "El usuario solo puede llevar letras, números, punto, guion y guion bajo (2 a 40 caracteres)" }, 400);
      if (pw.length < 6) return json({ error: "La contraseña necesita al menos 6 caracteres" }, 400);
      if (!ROLES.includes(rol)) return json({ error: "Rol no válido" }, 400);
      const { data, error } = await admin.auth.admin.createUser({
        email: `${nombre.toLowerCase()}@${DOMINIO}`, password: pw, email_confirm: true,
      });
      if (error || !data.user) {
        return json({ error: /already|registered|exists/i.test(error?.message ?? "") ? "Ese usuario ya existe" : (error?.message ?? "No se pudo crear") }, 400);
      }
      const { error: e2 } = await admin.from("perfiles").insert({ id: data.user.id, nombre, rol });
      if (e2) { await admin.auth.admin.deleteUser(data.user.id); return json({ error: e2.message }, 400); }
      await admin.from("claves").insert({ id: data.user.id, pw: await cifra(pw) });
      return json({ ok: true });
    }

    if (b.accion === "editar" || b.accion === "eliminar") {
      const { data: p } = await admin.from("perfiles").select("id,rol").eq("nombre", String(b.nombre ?? "")).maybeSingle();
      if (!p) return json({ error: "No existe ese usuario" }, 404);
      if (b.accion === "eliminar") {
        if (p.rol === "maestro") return json({ error: "El perfil Maestro no se puede eliminar" }, 400);
        const { error } = await admin.auth.admin.deleteUser(p.id);
        if (error) return json({ error: error.message }, 400);
        return json({ ok: true });
      }
      if (b.pw) {
        if (String(b.pw).length < 6) return json({ error: "La contraseña necesita al menos 6 caracteres" }, 400);
        const { error } = await admin.auth.admin.updateUserById(p.id, { password: String(b.pw) });
        if (error) return json({ error: error.message }, 400);
        await admin.from("claves").upsert({ id: p.id, pw: await cifra(String(b.pw)) });
      }
      if (p.rol !== "maestro" && ROLES.includes(b.rol)) await admin.from("perfiles").update({ rol: b.rol }).eq("id", p.id);
      return json({ ok: true });
    }

    return json({ error: "Acción no válida" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
});
