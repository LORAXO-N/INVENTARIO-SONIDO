import os, json, base64, hashlib, hmac, threading
from contextlib import contextmanager, closing
from datetime import datetime
from functools import wraps
from zoneinfo import ZoneInfo
from cryptography.fernet import Fernet
from flask import Flask, request, session, jsonify, redirect, render_template

MASTER = "Cord.Semillero"
SECRET = os.environ.get("SECRET_KEY", "clave-local-cambiar")
DB_URL = os.environ.get("DATABASE_URL")          # Neon (producción). Sin esto usa data.json
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data.json")
PREFIX = {"video": "VD", "sonido": "SN", "instrumento": "INS"}
ESTADOS = ["En Stock", "En Préstamo", "En Mal estado"]   # "Sin Bodega" es automático
LIBRES = ("En Stock", "En Préstamo")                     # lo único que Bodega puede cambiar
ROLES = ("usuario", "bodega", "it")                      # roles asignables desde el engrane
ROL_LABEL = {"usuario": "Usuario", "bodega": "Bodega", "it": "IT", "maestro": "Maestro"}
BOD, MAE, IT = ("bodega", "it", "maestro"), ("maestro",), ("it", "maestro")   # IT: tickets y crear/eliminar bodegas

fernet = Fernet(base64.urlsafe_b64encode(hashlib.sha256(SECRET.encode()).digest()))
lock = threading.Lock()
app = Flask(__name__)
app.secret_key = SECRET
app.config.update(SESSION_COOKIE_SAMESITE="Lax")

enc = lambda p: fernet.encrypt(p.encode()).decode()
dec = lambda t: fernet.decrypt(t.encode()).decode()
now = lambda: datetime.now(ZoneInfo("America/Guatemala")).strftime("%Y-%m-%d %H:%M:%S")
err = lambda m, c=400: (jsonify(error=m), c)

def load():
    if DB_URL:
        import psycopg2
        with closing(psycopg2.connect(DB_URL)) as c, c.cursor() as cur:
            cur.execute("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v JSONB NOT NULL)")
            cur.execute("SELECT v FROM kv WHERE k='db'")
            r = cur.fetchone()
            c.commit()
            return r[0] if r else {}
    if os.path.exists(FILE):
        with open(FILE, encoding="utf-8") as f:
            return json.load(f)
    return {}

def save(d):
    if DB_URL:
        import psycopg2
        with closing(psycopg2.connect(DB_URL)) as c, c.cursor() as cur:
            cur.execute("INSERT INTO kv VALUES ('db', %s) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v",
                        (json.dumps(d, ensure_ascii=False),))
            c.commit()
    else:
        with open(FILE, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=1)

def normaliza(m):
    """Sin bodegas -> «Sin Bodega»; con bodegas -> «En Stock». No toca Préstamo ni Mal estado."""
    if m["estado"] in ("En Stock", "Sin Bodega"):
        m["estado"] = "En Stock" if m.get("bodegas") else "Sin Bodega"

def valida_estado(m, nuevo, bodegas, rol):
    if rol == "bodega" and (m["estado"] not in LIBRES or nuevo not in LIBRES):
        return "Bodega solo puede cambiar entre «En Stock» y «En Préstamo»"
    if nuevo == "En Préstamo" and not bodegas:
        return "Asigna una bodega antes de marcarlo en préstamo"

def lista_b(j):
    b = j.get("bodegas")
    return list(dict.fromkeys(b)) if isinstance(b, list) else []

@contextmanager
def db(write=True):
    with lock:
        d = load()
        for k, v in (("users", {}), ("materiales", []), ("bodegas", []), ("vales", []), ("tickets", []), ("contadores", {})):
            d.setdefault(k, v)
        if MASTER not in d["users"]:
            d["users"][MASTER] = {"pw": enc(os.environ.get("MASTER_PASSWORD", "semillero2026")), "rol": "maestro"}
        for m in d["materiales"]:                           # migra el formato anterior (una sola bodega)
            if "bodegas" not in m:
                b = m.pop("bodega", "")
                m["bodegas"] = [b] if b else []
            normaliza(m)
        yield d
        if write:
            save(d)

def need(*roles):
    def deco(f):
        @wraps(f)
        def w(*a, **k):
            if "u" not in session:
                return err("Sesión expirada", 401)
            if roles and session["rol"] not in roles:
                return err("Sin permiso", 403)
            return f(*a, **k)
        return w
    return deco

find = lambda d, c: next((m for m in d["materiales"] if m["correlativo"] == (c or "").strip().upper()), None)
info = lambda m: {"correlativo": m["correlativo"], "nombre": m["nombre"], "bodega": ", ".join(m["bodegas"])}
quien = lambda: {"usuario": session["u"], "rol": session["rol"]}
img_ok = lambda i: i if isinstance(i, str) and i.startswith("data:image/") else ""

@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        n, p = request.form.get("usuario", "").strip(), request.form.get("clave", "")
        with db(False) as d:
            u = d["users"].get(n)
        try:
            ok = u and hmac.compare_digest(dec(u["pw"]).encode(), p.encode())
        except Exception:
            ok = False
        if ok:
            session.update(u=n, rol=u["rol"])
            return redirect("/")
        return render_template("login.html", error="Usuario o contraseña incorrectos")
    return render_template("login.html")

@app.route("/logout")
def logout():
    session.clear()
    return redirect("/login")

@app.route("/")
def home():
    if "u" not in session:
        return redirect("/login")
    return render_template("app.html", u=session["u"], rol=session["rol"], rol_label=ROL_LABEL[session["rol"]])


@app.get("/api/materiales")
@need(*BOD)
def mat_list():
    t = request.args.get("tipo")
    with db(False) as d:
        return jsonify([m for m in d["materiales"] if not t or m["tipo"] == t])

@app.post("/api/materiales")
@need(*BOD)
def mat_new():
    j = request.json or {}
    t, n, bs = j.get("tipo"), (j.get("nombre") or "").strip(), lista_b(j)
    if t not in PREFIX or not n:
        return err("Escribe el nombre del material")
    with db() as d:
        if any(b not in d["bodegas"] for b in bs):
            return err("Bodega inexistente")
        p = PREFIX[t]
        d["contadores"][p] = d["contadores"].get(p, 0) + 1
        m = {"correlativo": f"{p}-{d['contadores'][p]:04d}", "tipo": t, "nombre": n,
             "imagen": img_ok(j.get("imagen")), "bodegas": bs, "estado": "En Stock"}
        normaliza(m)
        d["materiales"].append(m)
        return jsonify(m)

@app.put("/api/materiales/<c>")
@need(*BOD)
def mat_edit(c):
    j = request.json or {}
    with db() as d:
        m = find(d, c)
        if not m:
            return err("No existe", 404)
        nuevas = lista_b(j) if "bodegas" in j else m["bodegas"]
        if any(b not in d["bodegas"] for b in nuevas):
            return err("Bodega inexistente")
        e = j.get("estado")
        cambia = e in ESTADOS and e != m["estado"]
        if cambia:                                          # se valida todo antes de modificar nada
            msg = valida_estado(m, e, nuevas, session["rol"])
            if msg:
                return err(msg)
        if (j.get("nombre") or "").strip():
            m["nombre"] = j["nombre"].strip()
        if j.get("imagen"):
            m["imagen"] = img_ok(j["imagen"]) or m["imagen"]
        m["bodegas"] = nuevas
        if cambia:
            m["estado"] = e
        normaliza(m)
        return jsonify(m)

@app.delete("/api/materiales/<c>")
@need(*BOD)
def mat_del(c):
    with db() as d:
        m = find(d, c)
        if not m:
            return err("No existe", 404)
        if m["estado"] == "En Préstamo":
            return err("Está en préstamo: registra su Entrada antes de eliminarlo")
        d["materiales"].remove(m)
        return jsonify(ok=True)

@app.get("/api/buscar")
@need()
def buscar():
    q = request.args.get("q", "").strip().upper()
    with db(False) as d:
        return jsonify([m for m in d["materiales"] if q and (q in m["correlativo"] or q in m["nombre"].upper())][:6])


@app.get("/api/bodegas")
@need(*BOD)
def bod_list():
    with db(False) as d:
        return jsonify(d["bodegas"])

@app.post("/api/bodegas")
@need(*IT)
def bod_new():
    n = ((request.json or {}).get("nombre") or "").strip()
    if not n or "/" in n:
        return err("Escribe un nombre de bodega válido (sin «/»)")
    with db() as d:
        if n in d["bodegas"]:
            return err("Esa bodega ya existe")
        d["bodegas"].append(n)
        return jsonify(n)

@app.delete("/api/bodegas/<n>")
@need(*IT)
def bod_del(n):
    with db() as d:
        if n in d["bodegas"]:
            d["bodegas"].remove(n)
        for m in d["materiales"]:                           
            if n in m["bodegas"]:
                m["bodegas"].remove(n)
                normaliza(m)
        return jsonify(ok=True)

@app.post("/api/vales")
@need()
def vale_new():
    j = request.json or {}
    tipo, persona = j.get("tipo"), (j.get("persona") or "").strip()
    pedidos = [i for i in (j.get("items") or []) if isinstance(i, dict) and (i.get("correlativo") or "").strip()]
    if tipo not in ("Salida", "Entrada") or not persona or not pedidos:
        return err("Escribe al menos un correlativo, el tipo de vale y la persona")
    if len(pedidos) > 30:
        return err("Máximo 30 materiales por vale")
    with db() as d:
        usados, lista = set(), []
        for i in pedidos:                                   
            c = i["correlativo"].strip().upper()
            m = find(d, c)
            if not m:
                return err(f"{c}: correlativo no encontrado", 404)
            if c in usados:
                return err(f"{c}: está repetido en el vale")
            usados.add(c)
            if tipo == "Salida" and m["estado"] != "En Stock":
                return err(f"{c}: no se puede sacar, está «{m['estado']}»")
            if tipo == "Entrada" and m["estado"] == "En Stock":
                return err(f"{c}: ya está en stock, no tiene salida pendiente")
            lista.append((m, bool(i.get("mal"))))
        for m, mal in lista:
            if tipo == "Salida":
                m["estado"] = "En Préstamo"
            else:
                m["estado"] = "En Mal estado" if mal or m["estado"] == "En Mal estado" else "En Stock"
                normaliza(m)
        d["contadores"]["VL"] = d["contadores"].get("VL", 0) + 1
        v = {"id": f"VL-{d['contadores']['VL']:04d}", "fecha": now(), "tipo": tipo,
             "items": [info(m) for m, _ in lista], "persona": persona,
             "nota": (j.get("nota") or "").strip(), **quien()}
        d["vales"].append(v)
        return jsonify(v)

@app.post("/api/tickets")
@need()
def tk_new():
    j = request.json or {}
    desc = (j.get("descripcion") or "").strip()
    if not desc:
        return err("Describe la falla")
    with db() as d:
        m = find(d, j.get("correlativo"))
        if not m:
            return err("Correlativo no encontrado", 404)
        m["estado"] = "En Mal estado"
        d["contadores"]["TK"] = d["contadores"].get("TK", 0) + 1
        t = {"id": f"TK-{d['contadores']['TK']:04d}", "fecha": now(), "item": info(m),
             "descripcion": desc, "estado": "Abierto", **quien()}
        d["tickets"].append(t)
        return jsonify(t)

@app.get("/api/tickets")
@need(*IT)
def tk_list():
    with db(False) as d:
        return jsonify(list(reversed(d["tickets"]))[:500])

@app.put("/api/tickets/<tid>/cerrar")
@need(*IT)
def tk_close(tid):
    j = request.json or {}
    with db() as d:
        t = next((x for x in d["tickets"] if x["id"] == tid), None)
        if not t:
            return err("No existe", 404)
        if t["estado"] == "Cerrado":
            return err("Ese ticket ya está cerrado")
        t.update(estado="Cerrado", cierre_nota=(j.get("nota") or "").strip(),
                 cerrado_por=session["u"], fecha_cierre=now())
        if j.get("restaurar"):
            m = find(d, t["item"]["correlativo"])
            if m and m["estado"] == "En Mal estado":
                m["estado"] = "En Stock"
                normaliza(m)
        return jsonify(t)

def norm(v):                                                
    if "items" not in v:
        v = {**v, "items": [{k: v.get(k, "") for k in ("correlativo", "nombre", "bodega")}]}
    return {"rol": "", **v}

@app.get("/api/historial")
@need()
def historial():
    q = request.args.get("q", "").strip().lower()
    with db(False) as d:
        regs = [norm(v) for v in d["vales"]]
        if session["rol"] in IT:
            regs += [{"id": t["id"], "fecha": t["fecha"], "tipo": "Ticket", "items": [t["item"]], "persona": "",
                      "nota": t["descripcion"], "usuario": t["usuario"], "rol": t["rol"]} for t in d["tickets"]]
    def coincide(r):
        textos = [r["id"], r["persona"], r["usuario"]] + [x for i in r["items"] for x in (i["correlativo"], i["nombre"])]
        return any(q in str(t).lower() for t in textos)
    res = [r for r in regs if not q or coincide(r)]
    res.sort(key=lambda r: r["fecha"], reverse=True)
    return jsonify(res[:300])

@app.get("/api/usuarios")
@need(*MAE)
def us_list():
    with db(False) as d:
        return jsonify([{"nombre": n, "rol": u["rol"], "pw": dec(u["pw"])} for n, u in d["users"].items()])

@app.post("/api/usuarios")
@need(*MAE)
def us_new():
    j = request.json or {}
    n, p, r = (j.get("nombre") or "").strip(), j.get("pw") or "", j.get("rol")
    if not n or "/" in n or not p or r not in ROLES:
        return err("Completa usuario, contraseña y rol")
    with db() as d:
        if n in d["users"]:
            return err("Ese usuario ya existe")
        d["users"][n] = {"pw": enc(p), "rol": r}
        return jsonify(ok=True)

@app.put("/api/usuarios/<n>")
@need(*MAE)
def us_edit(n):
    j = request.json or {}
    with db() as d:
        u = d["users"].get(n)
        if not u:
            return err("No existe", 404)
        if j.get("pw"):
            u["pw"] = enc(j["pw"])
        if n != MASTER and j.get("rol") in ROLES:
            u["rol"] = j["rol"]
        return jsonify(ok=True)

@app.delete("/api/usuarios/<n>")
@need(*MAE)
def us_del(n):
    if n == MASTER:
        return err("El perfil Maestro no se puede eliminar")
    with db() as d:
        d["users"].pop(n, None)
        return jsonify(ok=True)

if __name__ == "__main__":
    app.run(debug=True)
