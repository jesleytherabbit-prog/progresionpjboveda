// ==UserScript==
// @name         Bóveda → Progresión de Personaje
// @namespace    hp-avada-kedavra.progresion
// @version      4.0
// @description  Censo de todas las bóvedas (ranking de grageas, camadas por activación, casas, jugadores, inactivos) + progresión anual de cada personaje.
// @match        https://hp-avada-kedavra.foroactivo.com/*
// @match        https://*.github.io/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_setClipboard
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/jesleytherabbit-prog/progresionpjboveda/main/boveda-a-progresion.user.js
// @downloadURL  https://raw.githubusercontent.com/jesleytherabbit-prog/progresionpjboveda/main/boveda-a-progresion.user.js
// ==/UserScript==

(function () {
  "use strict";
  if (window.top !== window.self) return;

  // ─────────────────────────── constantes ───────────────────────────
  const LISTA_URL = "/t85-lista-de-bovedas";
  const K_CENSO = "censo-v1", K_METAS = "metas-v1", K_PREF = "pref-v1", K_ENVIO = "envio-boveda", K_TEMAS = "temas-v1";
  const VERSION_LECTURA = 4; // si cambia la forma de leer, las bóvedas viejas se releen enteras
  const CLAVE_APP = "progresion-personaje-v1";
  const PAUSA_MS = 350;
  const POR_PAGINA = 15;
  const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
  const MES_IDX = { ene:0, feb:1, mar:2, abr:3, may:4, jun:5, jul:6, ago:7, sep:8, oct:9, nov:10, dic:11 };
  const CASAS = ["Gryffindor","Slytherin","Ravenclaw","Hufflepuff"];
  const COLOR_CASA = { Gryffindor:"#F0AFB4", Slytherin:"#A9D6BC", Ravenclaw:"#AFC3EC", Hufflepuff:"#F3DA95", "Sin casa":"#DDD0EA" };
  const METRICAS = { ganadas:"Ganadas (sin veteranía ni etapa)", gastadas:"Gastadas (suma de los «−»)" };

  // ─────────────────────────── utilidades ───────────────────────────
  const fmt = n => (n == null || isNaN(n)) ? "—" : Math.round(n).toLocaleString("es-AR");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const dormir = ms => new Promise(r => setTimeout(r, ms));
  const leerGM = (k, d) => { try { const v = GM_getValue(k, null); return v == null ? d : JSON.parse(v); } catch (_) { return d; } };
  const guardarGM = (k, v) => { try { GM_setValue(k, JSON.stringify(v)); } catch (e) { console.warn("[Censo]", e); } };
  const sinTildes = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");

  // "4 000", "70 741", "14,000", "1.370", "4000" -> entero
  const RE_NUM = /\d{1,3}(?:[ .,  ]\d{3})+(?!\d)|\d+/;
  function aNumero(t) {
    if (t == null) return null;
    const m = String(t).match(RE_NUM);
    return m ? parseInt(m[0].replace(/\D/g, ""), 10) : null;
  }

  // etiqueta: -1 si el campo dice «se quitan», 1 si dice «se añaden», 0 si dice las dos cosas («añaden/quitan»)
  // Se prueban varias lecturas del texto y gana la que cuadra con actuales − iniciales.
  function leerMovimiento(texto, ini, act, etiqueta = 0) {
    let t = (texto || "").trim();
    if (!t) return { mas: 0, menos: 0, cuadra: null };
    // "+4 000 + 1 200 - 1 200 = + 4 000" → vale el resultado, no la cuenta
    if (/=\s*[+\-−–]?\s*\d/.test(t)) t = t.slice(t.lastIndexOf("=") + 1);
    const fuera = t.replace(/\([^)]*\)/g, " ");
    if (/\d/.test(fuera)) t = fuera; // "860 (450+260+100+50)" → 860, pero "Veteranía (+2.000)" → 2.000
    const quita = /\b(?:quit|gast|rest[aoó]|descont|pag[aoó]|compr[aoó])/i.test(t);
    const pone = /añad|\bsum[aoó]|\bgan[aoó]|\bingres|\brecib/i.test(t);
    const neto = ini != null && act != null ? act - ini : null;
    const defecto = etiqueta || (quita ? -1 : pone ? 1 : neto != null && neto < 0 ? -1 : 1);
    const RE_TOK = /([+\-−–]?)\s*(\d{1,3}(?:[ .,\u00a0\u202f]\d{3})+(?!\d)|\d+)(\s*gra[gj]eas?)?/gi;
    const tokens = x => [...x.matchAll(RE_TOK)].map(m => ({ n: aNumero(m[2]), conSigno: !!m[1], unidad: !!m[3], signo: etiqueta < 0 ? -1 : /[\-−–]/.test(m[1]) ? -1 : m[1] ? 1 : defecto })).filter(k => k.n);
    const toks = tokens(t);
    const suma = l => l.reduce((r, k) => { r[k.signo > 0 ? "mas" : "menos"] += k.n; return r; }, { mas: 0, menos: 0 });
    // de la más estricta a la más amplia, para que "+500 por el evento 2024" no sume el año
    const lecturas = [toks.filter(k => k.unidad), toks.filter((k, i) => !i || k.conSigno), toks.slice(0, 1), toks, tokens(texto).filter(k => k.conSigno)].filter(l => l.length).map(suma);
    if (!lecturas.length) return { mas: 0, menos: 0, cuadra: null };
    const buena = neto != null && lecturas.find(l => l.mas - l.menos === neto);
    return { ...(buena || lecturas[0]), cuadra: neto == null ? null : !!buena };
  }

  function leerFechaPost(texto) {
    const t = (texto || "").toLowerCase();
    const hoy = new Date();
    if (/\bhoy\b/.test(t)) return [hoy.getFullYear(), hoy.getMonth(), hoy.getDate()];
    if (/\bayer\b/.test(t)) { const a = new Date(Date.now() - 864e5); return [a.getFullYear(), a.getMonth(), a.getDate()]; }
    const m = t.match(/(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)[a-zé]*\.?\s+(\d{4})/);
    return m ? [+m[3], MES_IDX[m[2]], +m[1]] : null;
  }
  function leerFechaDMY(t) {
    const m = String(t || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? [+m[3], +m[2] - 1, +m[1]] : null;
  }
  const fechaTxt = f => f ? `${String(f[2]).padStart(2, "0")}/${String(f[1] + 1).padStart(2, "0")}/${f[0]}` : "—";
  const fechaNum = f => f ? f[0] * 10000 + f[1] * 100 + f[2] : 0;
  function mesesDesde(f) {
    if (!f) return null;
    const h = new Date();
    return Math.max(1, (h.getFullYear() - f[0]) * 12 + (h.getMonth() - f[1]) + 1);
  }

  // texto de un elemento con " | " entre cada pedazo, para que "Iniciales</div><div>14.000" quede "Iniciales | 14.000"
  function textoSeparado(el) {
    const w = (el.ownerDocument || document).createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const partes = [];
    for (let n; (n = w.nextNode());) {
      if (n.parentNode && /^(STYLE|SCRIPT)$/.test(n.parentNode.nodeName)) continue;
      const t = n.textContent.trim(); if (t) partes.push(t);
    }
    return partes.join(" | ");
  }

  // Pide una página del foro. Reintenta si el foro está lento, y corta si se cayó la sesión
  // (si no, una página de login se leería como una bóveda vacía y pisaría datos buenos).
  async function traer(url) {
    let ultimo;
    for (let intento = 0; intento < 3; intento++) {
      if (intento) await dormir(1500 * intento * intento);
      let r, html;
      try { r = await fetch(url, { credentials: "same-origin" }); html = await r.text(); }
      catch (e) { ultimo = e; continue; }
      if (r.status === 429 || r.status >= 500) { ultimo = new Error(`HTTP ${r.status} en ${url}`); continue; }
      if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
      const doc = new DOMParser().parseFromString(html, "text/html");
      if (/\/login\b/.test(r.url) || (!doc.querySelector(".post") && doc.querySelector('input[type="password"][name="password"]'))) {
        const e = new Error("el foro pide iniciar sesión: conectate y volvé a intentar"); e.sesion = true; throw e;
      }
      if (!doc.querySelector(".post") && doc.querySelector(".post-section")) {
        // la plantilla móvil no trae el perfil ni las cajas como las lee el script
        const e = new Error("estás en la versión móvil del foro: abrilo en «versión de escritorio» y volvé a intentar"); e.sesion = true; throw e;
      }
      return doc;
    }
    throw ultimo;
  }

  // ─────────────────────────── lectura del foro ───────────────────────────
  // Lista de Bóvedas: [{tid, num, nombre, url}]
  async function leerLista() {
    const doc = await traer(LISTA_URL);
    const cont = doc.querySelector(".post .content");
    if (!cont) throw new Error("No encontré la Lista de Bóvedas");
    const salida = [], vistos = new Set();
    cont.querySelectorAll("a[href]").forEach(a => {
      const m = a.getAttribute("href").match(/\/t(\d+)(?:p\d+)?-([^?#]*)/);
      if (!m || m[1] === "85") return;
      // número de bóveda: el texto "NNN - " justo antes del link
      let prev = a.previousSibling, txt = "";
      while (prev && txt.length < 30) { txt = (prev.textContent || "") + txt; if (/\d+\s*-\s*$/.test(txt)) break; prev = prev.previousSibling; }
      const n = txt.match(/(\d{1,4})\s*-\s*$/);
      if (!n || vistos.has(m[1])) return;
      vistos.add(m[1]);
      salida.push({ tid: m[1], num: +n[1], nombre: a.textContent.trim(), slug: m[2] || "boveda" });
    });
    return salida;
  }

  function leerCaja(caja) {
    // se lee como texto línea por línea: "{Grageas actuales» 153 grageas"
    // (sirve tanto para cajas con .scaja-form como para las hechas a mano con <strong>)
    const copia = caja.cloneNode(true);
    copia.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
    copia.querySelectorAll("div,p").forEach(d => d.append("\n"));
    const pares = [];
    const texto = copia.textContent;
    texto.split("\n").forEach(linea => {
      const m = linea.match(/\{\s*([^»}]+?)\s*[»}]\s*(.*)$/);
      if (m) pares.push([m[1].trim().toLowerCase().replace(/\s+/g, " "), m[2].trim()]);
    });
    // solo cuentan los campos de grageas (hay cajas de Puntos Legendarios con el mismo formato)
    const dePL = pares.filter(([k]) => /legendari/.test(k)), propios = pares.filter(([k]) => !/legendari/.test(k));
    const valPL = re => { const p = dePL.find(([k]) => re.test(k)); return p ? aNumero(p[1]) : null; };
    const plAct = valPL(/actual/), plTot = valPL(/total/);
    if (!propios.some(([k]) => /gra[gj]ea|actual|total|añad|quit/.test(k))) return (plAct != null || plTot != null) ? { soloPL: true, plAct, plTot } : null;
    const busca = re => { const p = propios.find(([k]) => re.test(k) && /gra[gj]ea/.test(k)) || propios.find(([k]) => re.test(k)); return p ? p[1] : null; };
    // una caja puede traer «se añaden» y «se restan» por separado: se leen todos
    const RE_MAS = /añad|suman|ingresan/, RE_MENOS = /quit|rest|gast/;
    const movs = propios.filter(([k]) => RE_MAS.test(k) || RE_MENOS.test(k))
      .map(([k, v]) => ({ texto: v, etiqueta: RE_MAS.test(k) && RE_MENOS.test(k) ? 0 : RE_MENOS.test(k) ? -1 : 1 }));
    if (!movs.length && busca(/actual/) == null && busca(/total/) == null) return null; // no es de grageas (ej. "Nuevo inventario")
    const ini = aNumero(busca(/inicial/));
    let act = aNumero(busca(/actual/)), tot = aNumero(busca(/total/)), mas = 0, menos = 0, cuadra = null;
    if (movs.length === 1) {
      // hay quien pone el saldo que queda en «totales» y se olvida de «actuales»
      if (act == null && tot != null && ini != null && tot < ini) { act = tot; tot = null; }
      ({ mas, menos, cuadra } = leerMovimiento(movs[0].texto, ini, act, movs[0].etiqueta));
    } else if (movs.length) {
      movs.forEach(m => { const r = leerMovimiento(m.texto, null, null, m.etiqueta); mas += r.mas; menos += r.menos; });
      if (ini != null && act != null) cuadra = act - ini === mas - menos;
    }
    const enl = texto.match(/\{\s*(?:enlaces?|conceptos?|motivos?)\s*[»}]([\s\S]*)$/i);
    const mes = sinTildes(texto).trim().match(/^(enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre)\s+(?:de\s+)?(20\d\d)\b/i);
    return { plAct, plTot, ini, act, tot, mas, menos, cuadra, tieneMov: movs.length > 0,
      mes: mes ? [+mes[2], MES_IDX[mes[1].slice(0, 3).toLowerCase()]] : null,
      concepto: (enl ? enl[1].replace(/\s+/g, " ").trim() : "") + " " + movs.map(m => m.texto).join(" ") + " " + hrefs(caja).join(" "),
      enlaces: enlacesAMensajes(caja) };
  }

  const hrefs = el => [...el.querySelectorAll("a[href]")].map(a => { const h = a.getAttribute("href"); try { return decodeURIComponent(h); } catch (_) { return h; } });
  // links a mensajes del foro que pueden explicar un ingreso, en forma corta: "29216p75-coluddion#486994".
  // «Registro de canjes» no se abre: ahí se gasta, no se gana.
  function enlacesAMensajes(el) {
    const v = new Set();
    el.querySelectorAll("a[href]").forEach(a => {
      let u; try { u = new URL(a.getAttribute("href"), location.origin); } catch (_) { return; }
      if (u.hostname !== location.hostname) return;
      const m = u.pathname.match(/^\/t(\d+)(p\d+)?-([^/]*)/);
      if (!m || /registro-de-canjes/.test(m[3])) return;
      const post = (u.hash.match(/^#p?(\d+)/) || [])[1];
      v.add(`${m[1]}${m[2] || ""}-${m[3]}${post ? "#" + post : ""}`);
    });
    return [...v].slice(0, 12);
  }

  // grupos del foro: /g3-casa-gryffindor … /g10-ex-slytherin
  const GRUPO_CASA = { 3: ["Gryffindor", false], 4: ["Hufflepuff", false], 5: ["Ravenclaw", false], 6: ["Slytherin", false],
    7: ["Gryffindor", true], 8: ["Hufflepuff", true], 9: ["Ravenclaw", true], 10: ["Slytherin", true] };
  function leerPerfil(pp, autor) {
    if (!pp) return {};
    const campos = {};
    pp.querySelectorAll(".profileField").forEach(f => {
      const l = f.querySelector(".label");
      if (!l) return;
      const clave = sinTildes(l.textContent).replace(/[:\s]+$/g, "").trim().toLowerCase();
      campos[clave] = f.textContent.replace(l.textContent, "").trim();
    });
    const rangoEl = pp.querySelector(".rango");
    const rango = rangoEl ? ((rangoEl.querySelector("img") || {}).title || rangoEl.textContent).trim() : "";
    const todo = rango + " " + [...pp.querySelectorAll("img[title], img[alt]")].map(i => i.title || i.alt).join(" ");
    let casa = CASAS.find(c => new RegExp(c, "i").test(todo)) || null, exCasa = casa ? /\bex/i.test(rango) : false;
    // si el rango no la dice, la casa sale del grupo del usuario (el color del nombre: group-4 = Casa Hufflepuff)
    const g = autor && autor.querySelector('[class*="group-"]');
    const gn = g ? +((g.className.match(/group-(\d+)/) || [])[1]) : null;
    if (gn && GRUPO_CASA[gn]) [casa, exCasa] = GRUPO_CASA[gn];
    return {
      activacion: leerFechaDMY(campos["fecha de activacion"]),
      inscripcion: leerFechaDMY(campos["fecha de inscripcion"]),
      raza: campos["raza"] || "", etapa: campos["etapa"] || "", curso: campos["curso"] || "",
      faccion: campos["faccion"] || "", multicuenta: campos["multicuenta"] || "",
      rango, casa, exCasa,
      inactivo: /inactiv/i.test(rango)
    };
  }

  function totalPaginas(doc, tid) {
    let n = 1;
    doc.querySelectorAll(".pagination").forEach(p => { const m = p.textContent.match(/P[aá]gina\s*\d+\s*de\s*(\d+)/i); if (m) n = Math.max(n, +m[1]); });
    doc.querySelectorAll(`a[href*="/t${tid}p"]`).forEach(a => { const m = a.getAttribute("href").match(new RegExp(`/t${tid}p(\\d+)-`)); if (m) n = Math.max(n, Math.floor(+m[1] / POR_PAGINA) + 1); });
    return n;
  }

  const RE_INICIAL = /veteran|etapa|grageas? iniciales|bienvenida/i;
  // de dónde sale lo ganado y en qué se gasta (se lee del concepto y de los links de cada movimiento)
  const FUENTES = [
    ["sueldos", "Sueldos", /sueldo/i],
    ["puntos", "Canje de puntos", /canje.?de.?puntos|puntos.?de.?experiencia/i],
    ["clases", "Clases y exámenes", /clase|examen|tabl[oó]n.?de.?notas/i],
    ["misiones", "Misiones", /misi[oó]n/i],
    ["eventos", "Eventos y acontecimientos", /evento|acontecimiento|baile|feria|concurso/i],
    ["oficiales", "Roles oficiales", /oficial|profeta/i],
    ["recompensas", "Recompensas y aventuras", /recompensa|aventura/i],
    ["cumple", "Regalos de cumpleaños", /cumplea/i],
    ["reportes", "Reportes (wiki, PNJs, cronología)", /reportes?.?de.?(?:pnj|la.?wiki|la.?linea|la.?l[ií]nea)/i],
    ["hitos", "Hitos de empleo", /hito/i],
    ["quidditch", "Quidditch", /quidditch/i],
    ["devoluciones", "Devoluciones de canjes", /reintegro|devoluci|canje/i]
  ];
  // una devolución de canjes no es ganancia: se descuenta del gasto en canjes
  function anotarIngreso(d, txt, n) {
    const k = categoria(FUENTES, txt);
    if (k === "devoluciones") (d.gastos = d.gastos || []).push(["canjes", -n]);
    else (d.fuentes = d.fuentes || []).push([k, n]);
  }
  const GASTOS = [
    ["varitas", "Varitas", /varita/i],
    ["canjes", "Canjes", /canje/i],
    ["compras", "Compras y objetos", /compra|tienda|objeto|mascota/i]
  ];
  const NOMBRE_CAT = Object.fromEntries([...FUENTES, ...GASTOS].map(([k, n]) => [k, n]).concat([["otros", "Otros"], ["sinanotar", "Sin anotar en la bóveda"]]));
  const categoria = (lista, txt) => (lista.find(([, , re]) => re.test(txt)) || ["otros"])[0];
  const NUMRE = "(\\d{1,3}(?:[ .,\\u00a0\\u202f]\\d{3})+(?!\\d)|\\d+)";

  // posts escritos a mano, sin caja: "Grageas actuales: 160 · +525 grageas por sueldos · Grageas restantes: 1.205 · Grageas totales: 106.972"
  function leerLibre(cont) {
    const copia = cont.cloneNode(true);
    copia.querySelectorAll("blockquote, .codebox, script, style").forEach(e => e.remove());
    copia.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
    copia.querySelectorAll("div,p,li,tr").forEach(d => d.append("\n"));
    const t = copia.textContent.replace(/[ \t]+/g, " ");
    if (!/gra[gj]eas\s+(?:restantes|totales|actuales)\s*:/i.test(t)) return null;
    const val = lab => { const m = t.match(new RegExp(`gra[gj]eas\\s+${lab}\\s*:\\s*${NUMRE}`, "i")); return m ? aNumero(m[1]) : null; };
    const ini = val("actuales"), rest = val("restantes"), tot = val("totales");
    const partes = [];
    const re = new RegExp(`(?<=^|[\\s|(:.])([+\\-−–])\\s*${NUMRE}\\s*gra[gj]eas?\\s*(?:por\\s+)?([^\\n+\\-−–]{0,140})`, "gi");
    for (let m; (m = re.exec(t));) partes.push({ signo: m[1] === "+" ? 1 : -1, n: aNumero(m[2]), concepto: m[3] || "" });
    if (!partes.length && rest == null && tot == null) return null;
    return { ini, act: rest != null ? rest : (partes.length ? null : ini), tot, partes,
      enlaces: hrefs(cont).join(" "), mensajes: enlacesAMensajes(cont) };
  }

  const idPost = post => +((post.id || "").replace(/\D/g, "") || (post.className.match(/post--(\d+)/) || [])[1] || 0);
  function leerPostsDePagina(doc, movs, esPrimeraPagina) {
    // lo guardado de los posts de esta página se descarta antes de releer: así se van los movimientos editados o borrados
    const ids = [...doc.querySelectorAll(".post")].map(idPost).filter(Boolean);
    if (ids.length) { const a = Math.min(...ids), z = Math.max(...ids); for (const k of [...movs.keys()]) if (typeof k === "number") { const p = Math.floor(k / 1000); if (p >= a && p <= z) movs.delete(k); } }
    doc.querySelectorAll(".post").forEach((post, idx) => {
      if (esPrimeraPagina && idx === 0) return; // el primer post es la cabecera de la bóveda, no un movimiento
      const pid = idPost(post);
      const autor = post.querySelector("p.author");
      const f = leerFechaPost(autor ? autor.textContent : "");
      if (!f) return;
      const guardar = (orden, d) => { const fm = d.fecha || f; movs.set(pid ? pid * 1000 + orden : `${fechaNum(f)}-${movs.size}`,
        [pid ? pid * 1000 + orden : 0, fm[0], fm[1], fm[2], d.ganado, d.menos, d.act ?? null, d.tot ?? null, d.ini ?? null, d.inicial, d.ajuste, d.vet || 0, d.etapa || 0, d.fuentes || [], d.gastos || [], d.plAct ?? null, d.plTot ?? null,
          d.partes || null, d.enlaces || [], null, null, d.cuadra ?? null]); };
      // a qué tipo de «inicial» corresponde un texto: veteranía, cambio de etapa u otro (apertura, bienvenida…)
      const tipo = (d, txt, n) => { d.inicial += n; if (/veteran/i.test(txt)) d.vet = (d.vet || 0) + n; else if (/etapa/i.test(txt)) d.etapa = (d.etapa || 0) + n; };
      // un mismo post puede traer muchas cajas (ej. 28 movimientos juntos): cada caja es un movimiento
      const cajas = [...post.querySelectorAll(".scaja-content")];
      if (cajas.length) {
        let mes = null; // "MAYO 2021" escrito en la caja: vale para esa y las que siguen en el mismo post
        cajas.forEach((caja, i) => {
          const c = leerCaja(caja);
          if (!c) return;
          if (c.mes && c.mes[0] >= f[0] - 1 && c.mes[0] <= new Date().getFullYear()) mes = c.mes;
          const fecha = mes && (mes[0] !== f[0] || mes[1] !== f[1]) ? [mes[0], mes[1], 1] : f;
          if (c.soloPL) { guardar(i, { fecha, ganado: 0, menos: 0, inicial: 0, ajuste: 0, plAct: c.plAct, plTot: c.plTot }); return; }
          const d = { fecha, ganado: 0, menos: c.menos, inicial: 0, act: c.act, tot: c.tot, ini: c.ini, ajuste: 0, plAct: c.plAct, plTot: c.plTot, cuadra: c.cuadra };
          // la veteranía y los cambios de etapa son grageas INICIALES, nunca ganadas
          if (RE_INICIAL.test(c.concepto)) tipo(d, c.concepto, c.mas); else d.ganado = c.mas;
          // corrección/revisión (típicamente de moderación): trae totales pero no dice qué se añadió → no es ganado
          if (!c.tieneMov) d.ajuste = 1;
          if (d.ganado) anotarIngreso(d, c.concepto, d.ganado);
          if (d.menos) (d.gastos = d.gastos || []).push([categoria(GASTOS, c.concepto), d.menos]);
          if (c.mas) { d.partes = [[c.mas, recorte(c.concepto)]]; d.enlaces = c.enlaces; }
          guardar(i, d);
        });
        return;
      }
      const cont = post.querySelector(".content");
      const l = cont && leerLibre(cont);
      if (!l) return;
      const d = { ganado: 0, menos: 0, inicial: 0, act: l.act, tot: l.tot, ini: l.ini, ajuste: 0, fuentes: [], gastos: [] };
      const todoInicial = RE_INICIAL.test(l.enlaces) && l.partes.length === 1;
      l.partes.forEach(p => {
        if (p.signo < 0) { d.menos += p.n; d.gastos.push([categoria(GASTOS, p.concepto), p.n]); }
        else if (RE_INICIAL.test(p.concepto)) tipo(d, p.concepto, p.n);
        else if (todoInicial) tipo(d, l.enlaces, p.n);
        else { d.ganado += p.n; anotarIngreso(d, p.concepto, p.n); }
      });
      const suben = l.partes.filter(p => p.signo > 0);
      if (suben.length) { d.partes = suben.map(p => [p.n, recorte(todoInicial ? l.enlaces : p.concepto)]); d.enlaces = l.mensajes; }
      guardar(0, d);
    });
  }
  const recorte = t => String(t || "").replace(/https?:\/\/\S+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);

  // ─────────────────────────── mensajes de recompensas ───────────────────────────
  // Cada ingreso enlaza el mensaje donde se otorgó. Se abre ese mensaje, se busca al personaje y su monto,
  // y el tipo de recompensa sale del tema y del subforo donde está (no de cómo lo haya escrito el dueño).
  const temas = leerGM(K_TEMAS, {}); // { tid: título }
  const paginas = new Map();         // caché de esta sesión: muchas bóvedas enlazan los mismos mensajes
  const MAX_PAGINAS = 150;

  const partesEnlace = e => { const m = e.match(/^(\d+)(?:p(\d+))?-([^#]*)(?:#(\d+))?$/); return { tid: m[1], desde: +(m[2] || 0), slug: m[3], post: +(m[4] || 0) }; };

  function lineasDe(el) {
    const c = el.cloneNode(true);
    c.querySelectorAll("script, style").forEach(e => e.remove());
    c.querySelectorAll("blockquote").forEach(e => { if (e.querySelector("cite")) e.remove(); }); // lo citado es de otro mensaje (los spoilers sí se leen)
    c.querySelectorAll("br").forEach(b => b.replaceWith("\n"));
    c.querySelectorAll("div,p,li,tr,dd,dt,h1,h2,h3,h4").forEach(d => { d.prepend("\n"); d.append("\n"); });
    c.querySelectorAll("td,th").forEach(d => d.append(" "));
    return c.textContent.split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  }

  async function abrirPagina(tid, desde, slug) {
    const k = `${tid}p${desde}`;
    if (paginas.has(k)) { const v = paginas.get(k); paginas.delete(k); paginas.set(k, v); return v; }
    await dormir(PAUSA_MS);
    const doc = await traer(`/t${tid}${desde ? "p" + desde : ""}-${slug || "x"}`);
    const titulo = (doc.title || "").replace(/\s+-\s+P[aá]gina\s+\d+\s*$/i, "").trim();
    const foro = [...new Set([...doc.querySelectorAll('[itemtype*="Breadcrumb"] a[href*="/f"], a.nav[href*="/f"], a.nav[href*="/c"]')].map(a => a.textContent.replace(/[{}»●]/g, "").trim()).filter(Boolean))].join(" > ");
    const posts = [...doc.querySelectorAll(".post")].map(p => {
      const a = p.querySelector("p.author"), cont = p.querySelector(".content");
      return { id: idPost(p), fecha: leerFechaPost(a ? a.textContent : ""), autor: a && a.querySelector("strong") ? a.querySelector("strong").textContent.trim() : a ? a.textContent.trim() : "", lineas: cont ? lineasDe(cont) : [] };
    });
    const v = { titulo, foro, posts, total: totalPaginas(doc, tid) };
    paginas.set(k, v);
    if (paginas.size > MAX_PAGINAS) paginas.delete(paginas.keys().next().value);
    if (titulo) temas[tid] = titulo.slice(0, 90);
    return v;
  }

  // el post exacto del link; si los posts se corrieron de página, se busca en la de al lado
  async function buscarPost(e) {
    let desde = e.desde, pag = await abrirPagina(e.tid, desde, e.slug);
    if (!e.post) return { pag, post: null };
    for (let salto = 0; salto < 3; salto++) {
      const post = pag.posts.find(p => p.id === e.post);
      if (post) return { pag, post };
      const ids = pag.posts.map(p => p.id).filter(Boolean);
      const paso = !ids.length ? 0 : e.post > Math.max(...ids) ? 1 : e.post < Math.min(...ids) ? -1 : 0;
      const sig = desde + paso * POR_PAGINA;
      if (!paso || sig < 0 || sig >= pag.total * POR_PAGINA) break;
      desde = sig; pag = await abrirPagina(e.tid, desde, e.slug);
    }
    return { pag, post: null };
  }

  const TEMA_CAT = [
    ["veterania", /veteran/i], ["etapa", /etapa/i], ["apertura", /bienvenida/i],
    ["sueldos", /sueldo/i], ["puntos", /canje.?de.?puntos/i], ["clases", /tabl(?:o|ó)n.?de.?notas|tabla.?de.?notas|\bex[aá]men/i],
    ["quidditch", /quidditch/i], ["cumple", /cumplea/i], ["reportes", /reportes?.?de.?(?:pnj|la.?(?:wiki|l[ií]nea))/i],
    ["hitos", /\bhitos?\b/i], ["oficiales", /rol(?:eo)?s?.?oficial|\[\s*oficial|^oficial\b|profeta/i]
  ];
  const FORO_CAT = [
    ["quidditch", /quidditch/i], ["clases", /\bclases\b/i], ["cumple", /cumplea/i],
    ["eventos", /eventos|acontecimientos|concursos/i], ["misiones", /misiones|sagas/i]
  ];
  function categoriaMensaje(titulo, foro, lineas) {
    // el hilo de otra bóveda no dice de dónde salió nada
    if (/\bb[oó]veda\b/i.test(titulo) && /gringotts/i.test(foro)) return "otros";
    const h = TEMA_CAT.find(([, re]) => re.test(titulo)) || FORO_CAT.find(([, re]) => re.test(foro));
    if (h) return h[0];
    if (lineas && /rol(?:eo)?s? oficial|ficha final de la aventura/i.test(lineas.join(" "))) return "oficiales";
    return /recompensa|aventura/i.test(titulo) ? "recompensas" : "otros";
  }

  // ¿esta línea nombra al personaje? Para «Kang Tae-Yoon» valen "Kang-Tae Yoon", "Tae-Yoon" o "Kang Tae-Yoong",
  // pero no "Kang-Dae Jiho" ni "David E. Kang".
  function reconocedor(...nombres) {
    const PARTIC = /^(?:de|del|la|las|los|von|van|der|di|da|y)$/;
    const SALUDO = /^(?:listo|lista|hola|felicidades|enhorabuena|gracias|bueno|buenas|perfecto|perfecta|bienvenid[oa]|marchando|vale|correcto|aprobad[oa]|claro|okey|muy|para|recompensas?|sueldo)$/;
    const NOTA = /^(?:aceptable|supera|expectativas|extraordinari[oa]|insatisfactori[oa]|desastros[oa]|troll|ma|se|ee|ex|grageas?|puntos?|total|logros?|turnos?|posts?)$/;
    const trozos = t => sinTildes(t).toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9]+/).filter(x => x && !PARTIC.test(x));
    const propios = new Set(), sueltos = new Set();
    nombres.filter(Boolean).forEach(n => {
      trozos(n).forEach(x => { if (x.length > 1) propios.add(x); });
      const w = n.trim().split(/\s+/).filter(x => trozos(x).some(y => y.length > 2));
      if (w.length) [w[0], w[w.length - 1]].forEach(x => trozos(x).forEach(y => y.length > 2 && sueltos.add(y)));
    });
    const parecido = x => x.length >= 4 && [...propios].some(p => p.length >= 4 && Math.abs(p.length - x.length) <= 1 && (x.startsWith(p) || p.startsWith(x)));
    const mio = x => propios.has(x) || parecido(x);
    const RE_RACHA = /\p{Lu}[\p{L}\p{M}'’\-]*\.?(?:\s+(?:(?:de|del|la|las|los|von|van|der|di|da)\s+)*\p{Lu}[\p{L}\p{M}'’\-]*\.?)*/gu;
    return linea => (linea.match(RE_RACHA) || []).some(r => {
      let w = trozos(r);
      const nota = w.findIndex(x => NOTA.test(x) && !mio(x)); // "Kang Tae-Yoon Aceptable: 8 puntos"
      if (nota > 0) w = w.slice(0, nota);
      while (w.length && SALUDO.test(w[0]) && !mio(w[0])) w.shift();
      const mios = w.filter(mio);
      if (!mios.length || w.some(x => !mio(x) && x.length > 1)) return false;
      return mios.length > 1 || propios.size === 1 || sueltos.has(mios[0]) || parecido(mios[0]);
    });
  }

  const NUM_SRC = "(\\d{1,3}(?:[ .,\\u00a0\\u202f]\\d{3})+(?!\\d)|\\d+)";
  // total de una línea: lo que hay después del último «=», o el último número que dice «grageas»
  function totalLinea(l) {
    const ig = l.lastIndexOf("=");
    if (ig >= 0) { const m = l.slice(ig + 1).match(new RegExp("^\\s*[+]?\\s*" + NUM_SRC)); if (m && !/^\s*(?:puntos? legend|pl\b|turnos?|posts?)/i.test(l.slice(ig + 1 + m[0].length))) return { n: aNumero(m[1]), firme: true }; }
    const g = [...l.matchAll(new RegExp(NUM_SRC + "\\s*(?:de\\s+)?gra[gj]eas?", "gi"))].map(m => aNumero(m[1]));
    if (g.length) return { n: g[g.length - 1], firme: g.length === 1 };
    const f = l.match(new RegExp("[:→]\\s*" + NUM_SRC + "\\s*\\.?$"));
    return f ? { n: aNumero(f[1]), firme: false } : null;
  }

  // montos que el mensaje le da al personaje: { nombrado, montos: [...], declarado: total que afirma el mensaje o null }
  function montosDe(post, esPJ, esperado) {
    const L = post.lineas, propio = esPJ(post.autor);
    const conNombre = L.map((l, i) => [l, i]).filter(([l]) => esPJ(l));
    const tot = [];
    for (const [l, i] of conNombre) {
      const t = totalLinea(l);
      if (t) { tot.push(t); continue; }
      // "● Smanix:" y el monto en los renglones de abajo
      if (/[:→]\s*$/.test(l)) for (const x of L.slice(i + 1, i + 5)) { const y = totalLinea(x); if (y && y.n) { tot.push({ n: y.n, firme: false }); break; } }
    }
    const montos = new Set(tot.map(t => t.n).filter(Boolean));
    if (tot.length > 1) montos.add(tot.reduce((a, t) => a + t.n, 0));
    let declarado = null;
    const conIgual = conNombre.filter(([l]) => l.includes("=")).map(([l]) => totalLinea(l)).filter(t => t && t.firme);
    if (tot.length === 1 && tot[0].firme) declarado = tot[0].n; else if (conIgual.length && tot[tot.length - 1] === tot.filter(t => t.firme).pop()) declarado = conIgual[conIgual.length - 1].n;
    // mensaje escrito por el propio personaje: la ficha del sueldo
    if (propio) {
      const su = L.map(l => (l.match(new RegExp("\\{?\\s*sueldo[^»:}\\d]*[»:}]\\s*[+]?" + NUM_SRC, "i")) || [])[1]).filter(Boolean).map(aNumero);
      if (su.length) { su.forEach(n => montos.add(n)); const t = su.reduce((a, b) => a + b, 0); montos.add(t); declarado = t; }
    }
    // el monto exacto escrito en grageas en un mensaje donde está el personaje (ej. lo que cobra el máster)
    if (esperado >= 20 && !montos.has(esperado) && (propio || conNombre.length)) {
      const re = new RegExp(NUM_SRC + "\\s*gra[gj]ea", "gi");
      if (L.some(l => (propio || esPJ(l)) && [...l.matchAll(re)].some(m => aNumero(m[1]) === esperado))) montos.add(esperado);
    }
    return { nombrado: propio || conNombre.length > 0, montos: [...new Set([...(montos.has(esperado) ? [esperado] : []), ...(declarado != null ? [declarado] : []), ...montos])].slice(0, 12), declarado };
  }

  // resultado guardado por mensaje: [categoría, montos, declarado, encontrado (1/0), nombrado (1/0), fecha del mensaje]
  async function leerMensaje(enlace, esPJ, esperado) {
    const e = partesEnlace(enlace);
    const { pag, post } = await buscarPost(e);
    let p = post;
    // sin ancla (o ancla mal copiada): el post de la página que le da justo ese monto
    if (!p) p = pag.posts.find(x => montosDe(x, esPJ, 0).montos.includes(esperado)) || null;
    const cat = categoriaMensaje(pag.titulo, pag.foro, p && p.lineas);
    if (!p) return [cat, [], null, 0, 0];
    const r = montosDe(p, esPJ, esperado);
    return [cat, r.montos, r.declarado, 1, r.nombrado ? 1 : 0, p.fecha];
  }

  // abre los mensajes que todavía no se leyeron para una bóveda
  async function verificarMensajes(lista, msj, nombres, aviso, cancelado) {
    const esPJ = reconocedor(...nombres);
    const pend = [], vistos = new Set();
    for (const m of lista) for (const e of m[18] || []) if (!msj[e] && !vistos.has(e)) { vistos.add(e); pend.push([e, (m[17] || []).reduce((a, p) => a + p[0], 0)]); }
    for (let i = 0; i < pend.length; i++) {
      if (cancelado && cancelado()) return false;
      aviso && aviso(i + 1, pend.length);
      const [e, n] = pend[i];
      try { msj[e] = await leerMensaje(e, esPJ, n); }
      catch (err) {
        if (err.sesion) throw err;
        // borrado o sin permiso: queda anotado; si fue un corte de red, se reintenta la próxima vez
        if (/HTTP 4/.test(err.message)) msj[e] = [categoriaMensaje(partesEnlace(e).slug, "", null), [], null, 0, 0];
      }
    }
    return true;
  }

  // Reparte un ingreso entre los mensajes que enlaza y corrige su tipo.
  // m[13] fuentes · m[19] reparto [[categoría, monto, enlace]] · m[20] estado: ok | origen | distinto | texto
  function repartir(m, msj) {
    if (!m[17] || !m[17].length) return;
    const total = m[17].reduce((a, p) => a + p[0], 0), txt = m[17].map(p => p[1]).join(" ");
    const grupos = new Map(); // un grupo por tema (petición y aprobación suelen ser el mismo)
    for (const e of m[18] || []) {
      const x = partesEnlace(e), r = msj[e];
      const g = grupos.get(x.tid) || { cat: null, montos: new Set(), sumas: [], declarado: null, enlace: e };
      const cat = r ? r[0] : categoriaMensaje(x.slug.replace(/-/g, " "), "", null);
      if (!g.cat || g.cat === "otros") g.cat = cat;
      if (r) { r[1].forEach(n => g.montos.add(n)); if (r[2] != null) { g.sumas.push(r[2]); g.declarado = r[2]; if (g.sumas.length === 1 || r[2] === total) g.enlace = e; } }
      grupos.set(x.tid, g);
    }
    for (const g of grupos.values()) if (g.sumas.length > 1) g.montos.add(g.sumas.reduce((a, b) => a + b, 0));
    const porTexto = t => /veteran/i.test(t) ? "veterania" : /etapa/i.test(t) ? "etapa" : RE_INICIAL.test(t) ? "apertura" : categoria(FUENTES, t);
    const cat = g => g.cat && g.cat !== "otros" ? g.cat : porTexto(txt);
    const gs = [...grupos.values()];
    let rep = null, estado = "texto";
    if (m[17].length > 1) { // post a mano, con varios «+» y su concepto
      let bien = 0;
      rep = m[17].map(([n, t]) => { const g = gs.find(g => g.montos.has(n)); if (g) bien++; return [g ? cat(g) : porTexto(t), n, g ? g.enlace : null]; });
      estado = bien === rep.length ? "ok" : gs.length ? "origen" : "texto";
    } else if (!gs.length) rep = [[porTexto(txt), total, null]];
    else {
      // la veteranía se anota a veces con los 600 de arcanos incluidos: 2.600 = 2.000 + 600
      const justo = gs.find(g => g.montos.has(total)) || gs.find(g => cat(g) === "veterania" && [...g.montos].some(n => n >= 2000 && n * 1.3 === total));
      if (justo) { rep = [[cat(justo), total, justo.enlace]]; estado = "ok"; }
      else if (gs.length === 1) { rep = [[cat(gs[0]), total, gs[0].enlace]]; estado = gs[0].declarado != null ? "distinto" : "origen"; }
      else {
        // 2.440 = 2.000 de veteranía + 140 de sueldo + 300 de cumpleaños
        const conMonto = gs.filter(g => g.montos.size), sinMonto = gs.filter(g => !g.montos.size);
        const elegir = (i, falta, acc) => {
          if (i === conMonto.length) return falta === 0 && !sinMonto.length ? acc : falta > 0 && sinMonto.length === 1 ? [...acc, [cat(sinMonto[0]), falta, sinMonto[0].enlace]] : null;
          const g = conMonto[i], ops = [...g.montos].sort((a, b) => (b === g.declarado) - (a === g.declarado));
          for (const n of ops) if (n <= falta) { const r = elegir(i + 1, falta - n, [...acc, [cat(g), n, g.enlace]]); if (r) return r; }
          return null;
        };
        rep = elegir(0, total, []);
        if (rep) estado = sinMonto.length ? "origen" : "ok";
        else {
          const cats = new Set(gs.map(cat));
          const dec = conMonto.filter(g => g.declarado != null), suma = dec.reduce((a, g) => a + g.declarado, 0);
          if (cats.size > 1 && dec.length && suma < total) {
            rep = dec.map(g => [cat(g), g.declarado, g.enlace]);
            const resto = gs.find(g => g.declarado == null);
            rep.push([resto ? cat(resto) : "otros", total - suma, resto ? resto.enlace : null]);
          } else rep = [[cat(gs[0]), total, gs[0].enlace]];
          estado = sinMonto.length ? "origen" : "distinto";
        }
      }
    }
    // entra y sale en el mismo movimiento (arcanos de veteranía): el mensaje suele hablar de otra cosa
    if (estado === "distinto" && m[5] === total) estado = "origen";
    const d = { gan: 0, ini: 0, vet: 0, etapa: 0, fuentes: [], gastos: (m[14] || []).filter(g => g[1] > 0) };
    for (const [c, n] of rep) {
      if (c === "veterania") { d.ini += n; d.vet += n; }
      else if (c === "etapa") { d.ini += n; d.etapa += n; }
      else if (c === "apertura") d.ini += n;
      else { d.gan += n; if (c === "devoluciones") d.gastos.push(["canjes", -n]); else d.fuentes.push([c, n]); }
    }
    m[4] = d.gan; m[9] = d.ini; m[11] = d.vet; m[12] = d.etapa; m[13] = d.fuentes; m[14] = d.gastos; m[19] = rep; m[20] = estado;
  }

  // Mucha gente edita el mismo post durante meses, y todo quedaría con la fecha del primer día.
  // Nada se cobra antes de otorgarse: si el mensaje confirmado es posterior, vale su fecha,
  // y lo que sigue en ese mismo post tampoco puede ser anterior.
  function corregirFechas(lista, msj) {
    let post = null, piso = null;
    for (const m of lista) {
      const p = Math.floor(m[0] / 1000);
      if (!p || p !== post) { post = p; piso = null; }
      if (m[20] === "ok") for (const r of m[19] || []) { const f = r[2] && msj[r[2]] && msj[r[2]][5]; if (f && fechaNum(f) > fechaNum(piso)) piso = f; }
      if (piso && fechaNum(piso) > fechaNum([m[1], m[2], m[3]])) [m[1], m[2], m[3]] = piso;
    }
  }

  // Lo ganado por mes: lo que suben las «Grageas totales» (así entra también lo que no se anotó como movimiento),
  // menos lo que fue veteranía o etapa. Si un post no trae totales, se usan sus «+».
  function calcularGanancias(lista, base, extra) {
    const ganMes = {};
    let ajustes = 0; const listaAjustes = [];
    const sumar = (y, m, v) => { if (v > 0) { const k = `${y}-${m}`; ganMes[k] = (ganMes[k] || 0) + v; } };
    // si la bóveda ya traía historia (totales mucho más altas que el primer saldo), esa diferencia no es de este mes
    let corriendo = base, antes = 0;
    for (const m of lista) { antes += m[4] + (m[9] || 0); if (m[7] != null) { if (base != null && m[7] - antes > base) corriendo = m[7] - antes; break; } }
    for (const m of lista) {
      if (m[7] != null && corriendo != null) {
        if (m[7] > corriendo) {
          if (m[10]) { ajustes += m[7] - corriendo; listaAjustes.push([m[1], m[2], m[7] - corriendo]); } // corrección sin concepto: no es ganado
          else sumar(m[1], m[2], m[7] - corriendo - (m[9] || 0));
          corriendo = m[7];
        }
      } else if (!m[10]) {
        sumar(m[1], m[2], m[4]);
        if (corriendo != null) corriendo += m[4] + (m[9] || 0); // ya contado: que no se repita cuando el próximo traiga totales
      }
      if (corriendo == null && m[7] != null) corriendo = m[7];
    }
    const sumaGan = () => Object.values(ganMes).reduce((a, b) => a + b, 0);
    // si la cabecera trae «Generales» y todavía falta, las correcciones sí eran ganancias: vuelven a su mes
    if (extra && extra.gen != null) for (const [y, m, v] of listaAjustes) {
      const falta = extra.gen - sumaGan(); if (falta <= 0) break;
      const d = Math.min(v, falta); sumar(y, m, d); ajustes -= d;
    }
    if (extra && extra.tot != null && corriendo != null && extra.tot > corriendo) {
      let resto = extra.tot - corriendo;
      // con el desglose «Generales» de la cabecera, lo ganado nunca puede pasarse de ese número
      if (extra.gen != null) resto = Math.min(resto, Math.max(0, extra.gen - sumaGan()));
      sumar(extra.fecha[0], extra.fecha[1], resto);
    }
    return { ganMes, ajustes };
  }

  // Lee (o actualiza) una bóveda. previo = datos guardados o null
  // modo: "rapida"  → solo la 1ª página (cabecera + perfil); conserva los movimientos ya leídos
  //       "movs"    → además lee las páginas nuevas (o todas, si nunca se leyó completa)
  //       "completa"→ relee todas las páginas desde cero
  async function leerBoveda(item, previo, modo, aviso, cancelado) {
    // lo leído con una versión anterior no tiene los links de cada movimiento: se relee entero
    if (previo && modo === "movs" && previo.v !== VERSION_LECTURA) modo = "completa";
    const base = `/t${item.tid}`, slug = item.slug || "boveda";
    const urlPag = i => i ? `${base}p${i * POR_PAGINA}-${slug}` : `${base}-${slug}`;
    const doc0 = await traer(urlPag(0));
    const n = totalPaginas(doc0, item.tid);
    const primero = doc0.querySelector(".post");
    if (!primero) throw new Error("no pude ver la bóveda (¿borrada o sin permiso?)");
    const autor = primero && primero.querySelector("p.author");
    const linkU = autor && autor.querySelector('a[href*="/u"]');
    const dueno = autor && autor.querySelector("strong") ? autor.querySelector("strong").textContent.trim() : (item.nombre || "");
    const uid = linkU ? (linkU.getAttribute("href").match(/\/u(\d+)/) || [])[1] : null;
    const perfil = leerPerfil(primero && primero.querySelector(".postprofile"), autor);
    // cabecera del primer post ("Grageas Iniciales: 4 000" o una cabecera armada a mano con "Iniciales | 14.000")
    const contCab = primero && primero.querySelector(".content");
    const cab = contCab ? textoSeparado(contCab) : "";
    const deCab = lab => {
      const m = cab.match(new RegExp(`(?:gra[gj]eas\\s+)?${lab}\\s*[:»}]?\\s*(?:\\|\\s*)*(\\d{1,3}(?:[ .,\\u00a0\\u202f]\\d{3})+(?!\\d)|\\d+)`, "i"));
      return m ? aNumero(m[1]) : null;
    };
    const cabIni = deCab("iniciales"), cabTot = deCab("totales"), cabAct = deCab("actuales");
    const cabGen = deCab("generales"); // desglose de la cabecera: lo ganado activamente
    const cabPL = lab => { const m = cab.match(new RegExp(`legendarios\\s+${lab}\\s*[:»}]?\\s*(?:\\|\\s*)*(\\d{1,3}(?:[ .,]\\d{3})+(?!\\d)|\\d+)`, "i")); return m ? aNumero(m[1]) : null; };
    const edic = primero ? (primero.textContent.match(/[UÚ]ltima edici[oó]n por .+? el (.+?),?\s*editado/i) || [])[1] : null;
    const fechaEdic = edic ? leerFechaPost(edic) : null;

    const movs = new Map((previo && modo !== "completa" ? previo.movs || [] : []).map(m => [m[0], m]));
    leerPostsDePagina(doc0, movs, true);
    let completo = !!(previo && previo.completo && modo !== "completa"), leidas = previo ? previo.paginasLeidas || 1 : 1;
    const desde = modo === "rapida" ? n : (completo ? Math.max(1, leidas - 1) : 1);
    for (let i = desde; i < n; i++) {
      aviso && aviso(i + 1, n);
      await dormir(PAUSA_MS);
      leerPostsDePagina(await traer(urlPag(i)), movs);
    }
    if (modo !== "rapida") { completo = true; leidas = n; }
    // orden de publicación (el número de post); la fecha solo desempata lo que no lo tenga
    const lista = [...movs.values()].sort((a, b) => a[0] && b[0] ? a[0] - b[0] : fechaNum([a[1], a[2], a[3]]) - fechaNum([b[1], b[2], b[3]]));
    // de dónde salió cada ingreso: se abre el mensaje enlazado (solo los que falten)
    const msj = Object.assign({}, previo && modo !== "completa" ? previo.msj : null);
    if (modo !== "rapida" && pref.verificar) await verificarMensajes(lista, msj, [dueno, item.nombre], (i, t) => aviso && aviso(i, t, "mensaje"), cancelado);
    const enUso = new Set(lista.flatMap(m => m[18] || []));
    for (const k in msj) if (!enUso.has(k)) delete msj[k];
    lista.forEach(m => repartir(m, msj));
    corregirFechas(lista, msj);
    const ult = lista.reduce((u, m) => !u || fechaNum([m[1], m[2], m[3]]) >= fechaNum([u[1], u[2], u[3]]) ? m : u, null);
    const ultTot = [...lista].reverse().find(m => m[7] != null);
    const ultAct = [...lista].reverse().find(m => m[6] != null);
    // la cabecera actualizada es requisito del foro: si está, manda ella; si no, el último post leído
    const postTot = ultTot ? ultTot[7] : null;
    const usarCab = cabTot != null && cabAct != null;
    // grageas iniciales = las de apertura + todo lo que llegó por veteranía o por etapa (no son ganadas activamente)
    const primeroConIni = lista.find(m => m[8] != null);
    let apertura = primeroConIni ? primeroConIni[8] : null;
    // hay quien pone como «iniciales» el saldo ya sumado (22.000, +18.000, 22.000): la apertura es lo que había antes
    if (primeroConIni && primeroConIni[6] === apertura) {
      const sumado = primeroConIni[4] + (primeroConIni[9] || 0) - primeroConIni[5];
      if (sumado > 0 && sumado <= apertura) apertura -= sumado;
    }
    const { ganMes, ajustes } = calcularGanancias(lista, apertura, completo && usarCab ? { tot: cabTot, gen: cabGen, fecha: fechaEdic || [new Date().getFullYear(), new Date().getMonth()] } : null);
    const iniPost = apertura != null ? apertura + lista.reduce((s, m) => s + (m[9] || 0), 0) + ajustes : null;
    const totFinal = usarCab ? cabTot : (postTot != null ? postTot : cabTot);
    let iniciales = Math.max(cabIni ?? 0, iniPost ?? 0) || (cabIni ?? iniPost);
    if (cabGen != null && totFinal != null && totFinal - cabGen >= 0) iniciales = totFinal - cabGen; // si la cabecera trae «Generales», manda
    // solo se puede saber cuánto ganó si se conoce toda su veteranía/etapa: con «Generales» o con todos los movimientos leídos
    const iniVerif = cabGen != null || completo;
    // desglose de las iniciales: apertura + veteranías + cambios de etapa + otros; lo que no se explica queda «sin clasificar»
    const sumaCol = i => lista.reduce((s, m) => s + (m[i] || 0), 0);
    const vet = sumaCol(11), etapa = sumaCol(12), otrosIni = Math.max(0, sumaCol(9) - vet - etapa);
    const desglose = completo && apertura != null && iniciales != null ? {
      apertura, vet, etapa, otros: otrosIni,
      sinClasificar: Math.max(0, iniciales - apertura - vet - etapa - otrosIni)
    } : null;
    let ultimoMov = ult ? [ult[1], ult[2], ult[3]] : null;
    if (previo && previo.ultimoMov && fechaNum(previo.ultimoMov) > fechaNum(ultimoMov)) ultimoMov = previo.ultimoMov;
    if (usarCab && fechaEdic && fechaNum(fechaEdic) > fechaNum(ultimoMov)) ultimoMov = fechaEdic;
    return {
      tid: item.tid, num: item.num, nombreLista: item.nombre, slug,
      dueno, uid, ...perfil,
      iniciales, iniVerif, desglose,
      plAct: (lista.filter(m => m[15] != null).pop() || [])[15] ?? cabPL("actuales"),
      plTot: (lista.filter(m => m[16] != null).pop() || [])[16] ?? cabPL("totales"),
      actuales: usarCab ? cabAct : (ultAct ? ultAct[6] : cabAct),
      totales: totFinal,
      fuente: usarCab ? "cabecera" : "posts",
      ultimoMov, paginas: n, paginasLeidas: leidas, completo, movs: lista, msj, ganMes, leido: Date.now(),
      v: previo && modo === "rapida" ? previo.v : VERSION_LECTURA
    };
  }

  // ─────────────────────────── cálculos ───────────────────────────
  function sumaPeriodo(b, anio, mes) {
    let mas = 0, menos = 0, cant = 0;
    for (const m of b.movs || []) {
      if (anio && m[1] !== anio) continue;
      if (mes != null && m[2] !== mes) continue;
      mas += m[4]; menos += m[5]; if (m[4] || m[5]) cant++;
    }
    return { mas, menos, cant };
  }
  // en toda la historia se usan los números oficiales de la bóveda; en un año, la suma de los posts
  function ganado(b, anio) {
    if (!anio) return (b.iniVerif && b.totales != null && b.iniciales != null) ? Math.max(0, b.totales - b.iniciales) : null;
    return ganadoMes(b, anio, null);
  }
  function ganadoMes(b, anio, mes) {
    if (!b.ganMes) return sumaPeriodo(b, anio, mes).mas;
    let t = 0;
    for (const k in b.ganMes) { const [y, m] = k.split("-").map(Number); if (y === anio && (mes == null || m === mes)) t += b.ganMes[k]; }
    return t;
  }
  function gastado(b, anio) {
    if (!anio && b.totales != null && b.actuales != null) return Math.max(0, b.totales - b.actuales);
    return sumaPeriodo(b, anio).menos;
  }
  function mensual(b, anio, metrica) {
    const meses = Array(12).fill(0);
    const movs = b.movs || [];
    if (metrica === "totales") {
      let previo = null; const ultimo = Array(12).fill(null), vet = Array(12).fill(0);
      for (const m of movs) { if (m[1] === anio) vet[m[2]] += m[9] || 0; if (m[7] == null) continue; if (m[1] < anio) previo = m[7]; else if (m[1] === anio) ultimo[m[2]] = m[7]; }
      for (let i = 0; i < 12; i++) { if (ultimo[i] == null) continue; meses[i] = previo == null ? 0 : Math.max(0, ultimo[i] - previo - vet[i]); previo = ultimo[i]; }
      return meses;
    }
    if (metrica === "ganadas") return meses.map((_, i) => ganadoMes(b, anio, i));
    for (const m of movs) if (m[1] === anio) meses[m[2]] += m[5];
    return meses;
  }
  const casaDe = b => b.casa || "Sin casa";
  const claveNombre = s => {
    const t = sinTildes(s).toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(x => x.length > 1);
    return t.length ? t[0] + " " + t[t.length - 1] : "";
  };
  function agruparJugadores(bovs) {
    const padre = new Map();
    const raiz = x => { while (padre.get(x) !== x) { padre.set(x, padre.get(padre.get(x))); x = padre.get(x); } return x; };
    const unir = (a, b) => { const ra = raiz(a), rb = raiz(b); if (ra !== rb) padre.set(ra, rb); };
    const porClave = new Map();
    bovs.forEach(b => {
      padre.set(b.tid, b.tid);
      [b.dueno, b.nombreLista].forEach(n => { const k = claveNombre(n); if (k && !porClave.has(k)) porClave.set(k, b.tid); });
    });
    bovs.forEach(b => {
      if (!b.multicuenta || /^ningun/i.test(b.multicuenta)) return;
      b.multicuenta.split(/\s*(?:,|&|\by\b|\/|;|\|)\s*/i).forEach(n => { const t = porClave.get(claveNombre(n)); if (t) unir(b.tid, t); });
    });
    const grupos = new Map();
    bovs.forEach(b => { const r = raiz(b.tid); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(b); });
    return [...grupos.values()];
  }

  // ─────────────────────────── estilos (noche de ensueño) ───────────────────────────
  // paleta: #F6D6E7 rosa · #DDB6E7 lila · #B18DBF malva · #8E7DAE lavanda · #5B4B6E noche
  const svgURI = t => `url("data:image/svg+xml,${encodeURIComponent(t)}")`;
  const NUBES = svgURI(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 260" preserveAspectRatio="xMidYMax slice"><g fill="#B18DBF" opacity=".55"><circle cx="60" cy="190" r="100"/><circle cx="210" cy="225" r="85"/><circle cx="350" cy="250" r="70"/><circle cx="880" cy="250" r="75"/><circle cx="1010" cy="215" r="90"/><circle cx="1150" cy="185" r="105"/></g><g fill="#DDB6E7" opacity=".8"><circle cx="10" cy="235" r="90"/><circle cx="140" cy="255" r="72"/><circle cx="270" cy="275" r="62"/><circle cx="960" cy="275" r="66"/><circle cx="1080" cy="250" r="76"/><circle cx="1195" cy="230" r="90"/></g><g fill="#F6D6E7"><circle cx="-5" cy="275" r="75"/><circle cx="85" cy="285" r="52"/><circle cx="190" cy="295" r="48"/><circle cx="1035" cy="295" r="50"/><circle cx="1125" cy="282" r="54"/><circle cx="1205" cy="272" r="74"/></g></svg>`);
  const ESTRELLAS = svgURI(`<svg xmlns="http://www.w3.org/2000/svg" width="420" height="320"><g fill="#fff"><path d="M60 40q2 13 15 15q-13 2-15 15q-2-13-15-15q13-2 15-15z"/><path d="M330 90q2 10 11 11q-9 2-11 11q-2-9-11-11q9-1 11-11z" opacity=".8"/><path d="M200 230q1 8 9 9q-8 1-9 9q-1-8-9-9q8-1 9-9z" opacity=".7"/><circle cx="130" cy="110" r="1.6"/><circle cx="250" cy="50" r="1.3"/><circle cx="390" cy="200" r="1.7"/><circle cx="90" cy="210" r="1.2"/><circle cx="300" cy="290" r="1.5"/><circle cx="20" cy="280" r="1.3"/><circle cx="170" cy="20" r="1"/><circle cx="360" cy="20" r="1.2"/></g><g fill="#F6D6E7"><circle cx="280" cy="170" r="2.4"/><circle cx="40" cy="150" r="2"/><circle cx="150" cy="290" r="2"/></g></svg>`);
  const LUNA = `<svg class="luna" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="58" fill="#F6D6E7" stroke="#5B4B6E" stroke-width="1.5"/><circle cx="60" cy="60" r="51" fill="#E9B9D3"/><g stroke="#FFF7F3" stroke-width="1.6" stroke-linecap="round">${Array.from({ length: 24 }, (_, k) => { const a = k * Math.PI / 12, r = k % 2 ? 40 : 47; return `<line x1="${(60 + 27 * Math.cos(a)).toFixed(1)}" y1="${(60 + 27 * Math.sin(a)).toFixed(1)}" x2="${(60 + r * Math.cos(a)).toFixed(1)}" y2="${(60 + r * Math.sin(a)).toFixed(1)}"/>`; }).join("")}</g><circle cx="60" cy="60" r="22" fill="#FFF7F3"/><path d="M66 45a16 16 0 1 0 8 24a13 13 0 0 1-8-24z" fill="#8E7DAE"/></svg>`;
  const RAMA = `<g fill="none" stroke="#B18DBF" stroke-width="1.4" stroke-linecap="round"><path d="M6 58C10 34 26 14 58 6"/><path d="M12 40q-8-6-6-14q9 4 6 14M20 28q-5-9 0-16q7 7 0 16M32 17q-1-9 6-13q4 9-6 13M16 38q10 2 14-5q-9-4-14 5M27 25q10 3 15-4q-9-5-15 4"/></g><circle cx="7" cy="7" r="3" fill="#E9B9D3"/>`;
  const ESQUINAS = ["", "scale(-1 1)", "scale(1 -1)", "scale(-1 -1)"].map((t, k) => `<svg class="esq e${k}" viewBox="0 0 64 64" aria-hidden="true"><g transform="translate(${k % 2 ? 64 : 0} ${k > 1 ? 64 : 0}) ${t}">${RAMA}</g></svg>`).join("");
  const CSS = `
  :host{all:initial}
  *{box-sizing:border-box}
  .fab,.fondo{--noche:#5B4B6E;--tinta:#4A3B5C;--suave:#75628C;--lav:#8E7DAE;--malva:#B18DBF;--lila:#DDB6E7;--rosa:#F6D6E7;--rosa-f:#E3A3C3;--vino:#A63F74;--papel:#FFF9F6;--linea:#EBD5E4;
    --tit:"Libre Caslon Text",Georgia,serif;--txt:"Alegreya Sans","Gill Sans",system-ui,sans-serif}
  button,select,input{font-family:var(--txt)}
  :focus-visible{outline:2px solid var(--vino);outline-offset:2px}
  .fab{position:fixed;right:18px;bottom:18px;z-index:2147483000;border:1.5px solid #F6D6E7;cursor:pointer;border-radius:999px;padding:11px 18px 11px 14px;display:flex;align-items:center;gap:8px;
    font:700 15px/1 var(--txt);color:#FFF9F6;background:${ESTRELLAS} center/210px,linear-gradient(135deg,#5B4B6E,#8E7DAE 60%,#B18DBF);box-shadow:0 6px 20px rgba(74,59,92,.4)}
  .fab::before{content:"☾";font-size:17px;color:#F6D6E7}
  .fab:hover{filter:brightness(1.08);transform:translateY(-1px)}
  .fondo{position:fixed;inset:0;z-index:2147483001;display:flex;align-items:center;justify-content:center;padding:58px 16px 22px;
    background:${NUBES} bottom/100% min(34%,280px) no-repeat,${ESTRELLAS},linear-gradient(180deg,#4E4066 0%,#6F5E90 45%,#A989BD 80%,#DDB6E7 100%)}
  .marco{position:relative;width:min(1120px,100%);height:min(100%,900px)}
  .luna{position:absolute;left:50%;top:-48px;width:96px;height:96px;margin-left:-48px;z-index:3;filter:drop-shadow(0 4px 10px rgba(74,59,92,.35))}
  .ven{position:relative;height:100%;display:flex;flex-direction:column;border-radius:26px;overflow:hidden;background:var(--papel);color:var(--tinta);
    font:500 15px/1.45 var(--txt);border:2px solid var(--noche);box-shadow:0 0 0 5px var(--rosa),0 0 0 6.5px var(--noche),0 24px 60px rgba(50,36,70,.5)}
  .cab{position:relative;padding:52px 22px 10px;text-align:center;background:linear-gradient(180deg,#F6D6E7,#FFF9F6)}
  .esq{position:absolute;width:58px;height:58px;pointer-events:none}
  .e0{left:10px;top:10px}.e1{right:10px;top:10px}.e2,.e3{display:none}
  .cab h1{margin:0;font:400 27px/1.15 var(--tit);color:var(--noche);text-wrap:balance}
  .cab #sub{display:block;margin-top:4px;font-size:14px;color:var(--suave)}
  .x{position:absolute;right:14px;top:14px;z-index:2;border:1.5px solid var(--noche);background:var(--papel);color:var(--noche);width:34px;height:34px;border-radius:50%;cursor:pointer;font-size:19px;line-height:1}
  .x:hover{background:var(--rosa)}
  .tabs{display:flex;gap:6px;margin:12px 0 0;padding:3px;overflow-x:auto;scrollbar-width:none}
  .tabs::before,.tabs::after{content:"";margin:auto}
  .tab{border:1.5px solid transparent;cursor:pointer;padding:6px 14px;border-radius:999px;background:transparent;color:var(--suave);font-weight:700;font-size:14.5px;white-space:nowrap}
  .tab:hover{background:var(--rosa)}
  .tab.on{background:var(--noche);color:#FFF9F6;border-color:var(--noche)}
  .cuerpo{flex:1;overflow:auto;padding:16px 22px 26px;scrollbar-color:var(--malva) transparent}
  .fila{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-bottom:12px}
  label.c{display:flex;flex-direction:column;gap:3px;font-size:13px;color:var(--suave);font-weight:700}
  label.k{display:flex;gap:8px;align-items:flex-start;font-size:14px;margin:0 0 12px;cursor:pointer}
  label.k input{accent-color:var(--noche);margin-top:3px}
  select,input{font-weight:500;font-size:15px;color:var(--tinta);background:#fff;border:1.5px solid var(--malva);border-radius:9px;padding:6px 10px;min-width:0;max-width:100%}
  .b{border:1.5px solid var(--malva);cursor:pointer;border-radius:999px;padding:7px 15px;font-weight:700;font-size:14px;color:var(--noche);background:#fff;white-space:nowrap}
  .b:hover:not(:disabled){background:var(--rosa)}
  .b.pri{background:#E9B1CC;border-color:var(--noche);color:#3F3150}
  .b.pri:hover:not(:disabled){background:#F0C3D8}
  .b:disabled{opacity:.5;cursor:default}
  .nota{font-size:14px;color:var(--suave);margin:6px 0 0;max-width:85ch}
  .vacio{text-align:center;padding:50px 10px;color:var(--suave)}
  .vacio b{display:block;font-size:30px;margin-bottom:6px;color:var(--malva)}
  table{width:100%;border-collapse:separate;border-spacing:0;font-size:14.5px}
  th{position:sticky;top:-16px;z-index:1;background:#F8E6F0;color:var(--noche);font-size:13px;text-align:left;padding:8px;white-space:nowrap;border-bottom:1.5px solid var(--malva)}
  th[data-k]{cursor:pointer}
  th.num,td.num{text-align:right}
  th.on{color:var(--vino)}
  td{padding:7px 8px;border-bottom:1px solid var(--linea);vertical-align:middle}
  tr:hover td{background:#FDF0F6}
  .num,.tv,.mv,.bv,.mp,.t input{font-variant-numeric:tabular-nums lining-nums}
  .pos{font-weight:700;color:var(--lav);width:34px}
  .top1 .pos,.top2 .pos,.top3 .pos{font-family:var(--tit);font-size:17px}
  .top1 .pos{color:#A87414}.top2 .pos{color:#7C7890}.top3 .pos{color:#A5633A}
  a.nom{color:var(--noche);font-weight:700;text-decoration:none}
  a.nom:hover{text-decoration:underline;color:var(--vino)}
  .sub{display:block;font-size:13px;color:var(--suave);font-weight:500}
  td:nth-child(2){min-width:200px}
  .chip{display:inline-block;padding:1px 9px;border-radius:999px;font-size:12.5px;font-weight:700;color:var(--tinta);white-space:nowrap}
  .tarjetas{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
  .t{border-radius:12px;padding:10px 13px;background:#fff;border:1px solid var(--linea)}
  .t .tt{font-size:13px;color:var(--suave);font-weight:700}
  .t .tv{font:400 23px/1.25 var(--tit);color:var(--noche);margin-top:3px}
  .t input{width:100%;margin-top:4px;font-size:18px;font-weight:700}
  .t.ok{background:#E5F2E6}
  .barra,.prog{height:9px;border-radius:6px;background:var(--linea);overflow:hidden;margin-top:6px}
  .barra i,.prog i{display:block;height:100%;background:linear-gradient(90deg,#E3A3C3,#B18DBF,#8E7DAE);border-radius:6px}
  .prog{height:12px;margin:12px 0 4px}.prog i{width:0;transition:width .3s}
  .meses{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:12px 0}
  .mes{border-radius:12px;background:#fff;border:1px solid var(--linea);padding:8px;text-align:center}
  .mes .mn{font-size:13px;font-weight:700;color:var(--suave)}
  .mes .mv{font:400 18px/1.3 var(--tit);color:var(--noche)}
  .mes .ma{font-size:12.5px;color:var(--suave)}
  .mes .mp{margin-top:4px;border-radius:8px;font-weight:700;font-size:12.5px;padding:1px 0;background:var(--rosa)}
  .mes .mp.ok{background:#CFE8D3}
  .mes.hoy{border:2px solid var(--malva)}
  .barras .br{display:flex;align-items:center;gap:8px;margin:6px 0}
  .barras .bn{width:110px;font-weight:700;font-size:14px}
  .barras .bb{flex:1;min-width:30px;height:18px;border-radius:9px;background:#F9EDF4;overflow:hidden}
  .barras .bb i{display:block;height:100%;border-radius:9px}
  .barras .bv{width:112px;text-align:right;font-weight:700;font-size:14px}
  .caja{border-radius:14px;background:#fff;border:1.5px solid var(--lila);padding:14px 16px;margin-bottom:14px}
  .caja h3{margin:0 0 8px;font:400 17px/1.3 var(--tit);color:var(--noche)}
  .err{color:var(--vino);font-size:14px}
  .grupo-n{display:block;font-size:13px;color:var(--suave)}
  .est{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12.5px;font-weight:700;white-space:nowrap;background:#EEE6F5;color:var(--noche)}
  .est.ok{background:#D9EDDC;color:#2C5A38}.est.mal{background:#FBDCE8;color:#8A2C5C}
  .movs{max-height:420px;overflow:auto}.movs th{top:0}
  svg{display:block;width:100%;height:auto}
  @media (max-width:700px){ .fondo{padding:44px 9px 12px} .luna{width:72px;height:72px;margin-left:-36px;top:-36px} .cab{padding:40px 12px 8px} .cab h1{font-size:22px} .esq{display:none} .cuerpo{padding:12px 12px 20px} .fila label.c{flex:1 1 130px} .fila label.c select,.fila label.c input{width:100%} .meses{grid-template-columns:repeat(3,1fr)} .barras .bn,.barras .bn[style]{width:88px!important} .barras .bv{width:84px} }
  @media (prefers-reduced-motion:no-preference){ .fondo{animation:entra .25s ease-out} @keyframes entra{from{opacity:0}} }
  `;

  // ─────────────────────────── estado de la UI ───────────────────────────
  let censo = leerGM(K_CENSO, { actualizado: 0, lista: [], bovedas: {} });
  let metas = leerGM(K_METAS, {});
  let pref = Object.assign({ tab: "ranking", orden: "actuales", dir: -1, anioAct: "", casa: "", etapa: "", periodo: "", buscar: "", pjTid: "", pjAnio: "", pjMetrica: "ganadas", ecoFuente: "sueldos", ecoGasto: "canjes", objetivo: 2500, verificar: true, movRevisar: false }, leerGM(K_PREF, {}));
  const guardarPref = () => guardarGM(K_PREF, pref);
  let raizUI, ven, escaneo = null;

  const tidActual = () => {
    const m = location.pathname.match(/^\/t(\d+)(?:p\d+)?-/);
    return m && document.querySelector(".scaja-content") ? m[1] : null;
  };

  function montar() {
    const host = document.createElement("div");
    host.id = "censo-avadense";
    document.body.appendChild(host);
    raizUI = host.attachShadow({ mode: "open" });
    const fuentes = document.createElement("link");
    fuentes.rel = "stylesheet";
    fuentes.href = "https://fonts.googleapis.com/css2?family=Libre+Caslon+Text&family=Alegreya+Sans:wght@500;700&display=swap";
    document.head.appendChild(fuentes);
    raizUI.innerHTML = `<style>${CSS}</style><button class="fab" type="button">Censo de bóvedas</button>`;
    raizUI.querySelector(".fab").onclick = abrir;
  }

  function abrir() {
    if (ven) return;
    const t = tidActual();
    if (t) { pref.pjTid = t; pref.tab = "progresion"; }
    const fondo = document.createElement("div");
    fondo.className = "fondo";
    fondo.innerHTML = `
      <div class="marco">${LUNA}<div class="ven" role="dialog" aria-modal="true" aria-label="Censo de Bóvedas">
        <div class="cab">${ESQUINAS}
          <h1>Censo de Bóvedas</h1><span id="sub"></span>
          <button class="x" title="Cerrar" aria-label="Cerrar">×</button>
          <div class="tabs">
            ${[["progresion","Mi progresión"],["ranking","Ranking"],["camadas","Camadas"],["casas","Casas"],["economia","Economía"],["jugadores","Jugadores"],["inactivos","Inactivos"],["datos","Datos"]]
              .map(([k, v]) => `<button class="tab" data-tab="${k}">${v}</button>`).join("")}
          </div>
        </div>
        <div class="cuerpo" id="cuerpo"></div>
      </div></div>`;
    raizUI.appendChild(fondo);
    ven = fondo;
    fondo.addEventListener("click", e => { if (e.target === fondo) cerrar(); });
    fondo.querySelector(".x").onclick = cerrar;
    fondo.querySelectorAll(".tab").forEach(b => b.onclick = () => { pref.tab = b.dataset.tab; guardarPref(); pintar(); });
    document.addEventListener("keydown", teclaEsc);
    pintar();
  }
  function teclaEsc(e) { if (e.key === "Escape") cerrar(); }
  function cerrar() { if (!ven) return; ven.remove(); ven = null; document.removeEventListener("keydown", teclaEsc); }

  const $ = s => ven.querySelector(s);
  const bovedas = () => Object.values(censo.bovedas);

  function pintar() {
    if (!ven) return;
    ven.querySelectorAll(".tab").forEach(b => { const on = b.dataset.tab === pref.tab; b.classList.toggle("on", on); if (on) b.parentNode.scrollLeft = b.offsetLeft - b.parentNode.clientWidth / 2 + b.offsetWidth / 2; });
    const n = bovedas().length;
    $("#sub").textContent = n ? `${n} bóveda${n === 1 ? "" : "s"} · ${censo.actualizado ? "actualizado " + new Date(censo.actualizado).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" }) : ""}` : "";
    const c = $("#cuerpo");
    ({ progresion: tabProgresion, ranking: () => tabRanking(false), inactivos: () => tabRanking(true), camadas: tabCamadas, casas: tabCasas, economia: tabEconomia, jugadores: tabJugadores, datos: tabDatos }[pref.tab] || tabDatos)(c);
  }

  const vacioCenso = c => {
    c.innerHTML = `<div class="vacio"><b>✧</b>Todavía no leí ninguna bóveda.<br>Andá a la pestaña <b style="display:inline;font-size:inherit;color:#A63F74">Datos</b> y tocá «Actualizar censo».</div>`;
  };

  // ── opciones comunes de filtro
  const anios = () => [...new Set(bovedas().flatMap(b => (b.movs || []).map(m => m[1])))].sort((a, b) => b - a);
  const aniosAct = () => [...new Set(bovedas().map(b => b.activacion && b.activacion[0]).filter(Boolean))].sort((a, b) => b - a);
  const etapas = () => [...new Set(bovedas().map(b => b.etapa).filter(Boolean))].sort();
  const opt = (v, t, sel) => `<option value="${esc(v)}"${String(sel) === String(v) ? " selected" : ""}>${esc(t)}</option>`;

  function filtros(c, conCasa = true) {
    return `<div class="fila">
      <label class="c">Buscar<input id="f-buscar" value="${esc(pref.buscar)}" placeholder="nombre…"></label>
      <label class="c">Activados en<select id="f-act">${opt("", "Todos", pref.anioAct)}${aniosAct().map(a => opt(a, a, pref.anioAct)).join("")}</select></label>
      ${conCasa ? `<label class="c">Casa<select id="f-casa">${opt("", "Todas", pref.casa)}${[...CASAS, "Sin casa"].map(k => opt(k, k, pref.casa)).join("")}</select></label>` : ""}
      <label class="c">Etapa<select id="f-etapa">${opt("", "Todas", pref.etapa)}${etapas().map(e => opt(e, e, pref.etapa)).join("")}</select></label>
      <label class="c">Ganado / gastado en<select id="f-per">${opt("", "Toda la historia", pref.periodo)}${anios().map(a => opt(a, a, pref.periodo)).join("")}</select></label>
    </div>${avisoParcial()}`;
  }
  function avisoParcial() {
    if (!pref.periodo) {
      const sinVer = bovedas().filter(b => !b.iniVerif && !b.inactivo).length;
      return sinVer ? `<p class="nota" style="margin:-4px 0 10px;color:#A63F74">✧ ${sinVer} bóveda${sinVer === 1 ? "" : "s"} todavía no tienen los movimientos leídos: su «ganadas» aparece como — porque sin eso no sé cuánto les llegó por veteranía o etapa. Para completarlas: Datos → «Leer movimientos».</p>` : "";
    }
    const faltan = bovedas().filter(b => !b.completo).length;
    return faltan ? `<p class="nota" style="margin:-4px 0 10px;color:#A63F74">✧ ${faltan} bóveda${faltan === 1 ? "" : "s"} todavía no tienen los movimientos leídos, así que sus números de ${esc(pref.periodo)} pueden estar incompletos. Para completarlos: Datos → «Leer movimientos».</p>` : "";
  }
  function enlazarFiltros(c) {
    const on = (id, k) => { const e = c.querySelector(id); if (!e) return; e.addEventListener(e.tagName === "INPUT" ? "input" : "change", () => { pref[k] = e.value; guardarPref(); pintar(); if (id === "#f-buscar") { const n = $("#f-buscar"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); };
    on("#f-buscar", "buscar"); on("#f-act", "anioAct"); on("#f-casa", "casa"); on("#f-etapa", "etapa"); on("#f-per", "periodo");
  }
  function filtrar(lista, conCasa = true) {
    const q = sinTildes(pref.buscar).toLowerCase().trim();
    return lista.filter(b =>
      (!q || sinTildes(b.dueno + " " + b.nombreLista).toLowerCase().includes(q)) &&
      (!pref.anioAct || (b.activacion && String(b.activacion[0]) === String(pref.anioAct))) &&
      (!conCasa || !pref.casa || casaDe(b) === pref.casa) &&
      (!pref.etapa || b.etapa === pref.etapa));
  }
  const chipCasa = b => `<span class="chip" style="background:${COLOR_CASA[casaDe(b)]}">${b.exCasa ? "Ex-" : ""}${esc(casaDe(b))}</span>`;
  const linkBov = b => `<a class="nom" href="/t${b.tid}-${esc(b.slug || "boveda")}" target="_blank">${esc(b.dueno || b.nombreLista)}</a>`;

  // ─────────── Ranking / Inactivos
  function filas(lista) {
    const per = pref.periodo ? +pref.periodo : null;
    return lista.map(b => {
      const vida = mesesDesde(b.activacion);
      const dg = b.desglose;
      return { b, actuales: b.actuales, totales: b.totales, ganadas: ganado(b, per), gastadas: gastado(b, per),
        vet: dg ? dg.vet : null, etapa: dg ? dg.etapa : null, sinclas: dg ? dg.sinClasificar : null,
        pormes: vida && ganado(b) != null ? ganado(b) / vida : null, activacion: fechaNum(b.activacion), ultimo: fechaNum(b.ultimoMov), nombre: (b.dueno || "").toLowerCase() };
    });
  }
  function ordenar(rows) {
    const k = pref.orden, d = pref.dir;
    return rows.sort((a, b) => {
      const x = a[k], y = b[k];
      if (typeof x === "string") return d * x.localeCompare(y);
      return d * ((x ?? -Infinity) - (y ?? -Infinity));
    });
  }
  function tabRanking(inactivos) {
    const c = $("#cuerpo");
    if (!bovedas().length) return vacioCenso(c);
    const rows = ordenar(filas(filtrar(bovedas().filter(b => !!b.inactivo === inactivos))));
    const perTxt = pref.periodo ? ` (${pref.periodo})` : "";
    const cols = [["nombre", "Personaje", ""], ["actuales", "Actuales", "num"], ["totales", "Totales", "num"], ["ganadas", "Ganadas" + perTxt, "num"],
      ["vet", "Veteranías", "num"], ["etapa", "Cambios de etapa", "num"], ["sinclas", "Sin clasificar", "num"],
      ["gastadas", "Gastadas" + perTxt, "num"], ["pormes", "Ganado / mes de vida", "num"], ["activacion", "Activación", ""], ["ultimo", "Último mov.", ""]];
    c.innerHTML = filtros(c) +
      (inactivos ? `<p class="nota" style="margin:-4px 0 10px">Personajes con rango «Inactivo» en su perfil. No entran en Ranking, Camadas, Casas ni Jugadores.</p>` : "") +
      (rows.length ? `<div style="overflow-x:auto"><table><thead><tr><th class="num">#</th>${cols.map(([k, t, cl]) => `<th class="${cl}${pref.orden === k ? " on" : ""}" data-k="${k}">${t}${pref.orden === k ? (pref.dir < 0 ? " ▾" : " ▴") : ""}</th>`).join("")}</tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="top${i + 1}"><td class="pos num">${i + 1}</td>
          <td>${linkBov(r.b)} ${chipCasa(r.b)}<span class="sub">Bóveda ${String(r.b.num || "").padStart(3, "0")}${r.b.etapa ? " · " + esc(r.b.etapa) : ""}${r.b.raza ? " · " + esc(r.b.raza) : ""}</span></td>
          <td class="num">${fmt(r.actuales)}</td><td class="num">${fmt(r.totales)}</td><td class="num"><b>${fmt(r.ganadas)}</b></td>
          <td class="num">${fmt(r.vet)}</td><td class="num">${fmt(r.etapa)}</td><td class="num"${r.sinclas ? ' style="color:#A63F74;font-weight:700" title="Correcciones sin concepto: conviene mirar la bóveda"' : ""}>${fmt(r.sinclas)}</td>
          <td class="num">${fmt(r.gastadas)}</td>
          <td class="num">${fmt(r.pormes)}</td><td>${fechaTxt(r.b.activacion)}</td><td>${fechaTxt(r.b.ultimoMov)}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="vacio"><b>✧</b>Nadie coincide con esos filtros.</div>`);
    enlazarFiltros(c);
    c.querySelectorAll("th[data-k]").forEach(th => th.onclick = () => {
      const k = th.dataset.k;
      if (pref.orden === k) pref.dir *= -1; else { pref.orden = k; pref.dir = k === "nombre" ? 1 : -1; }
      guardarPref(); pintar();
    });
  }

  // ─────────── Camadas (por año de activación)
  function tabCamadas(c) {
    if (!bovedas().length) return vacioCenso(c);
    const per = pref.periodo ? +pref.periodo : null;
    const activos = filtrar(bovedas().filter(b => !b.inactivo && b.activacion), true).filter(b => true);
    const porAnio = new Map();
    activos.forEach(b => { const a = b.activacion[0]; if (!porAnio.has(a)) porAnio.set(a, []); porAnio.get(a).push(b); });
    const anios = [...porAnio.keys()].sort((a, b) => b - a);
    c.innerHTML = filtros(c) + `<p class="nota" style="margin:-4px 0 12px">Cada camada son los personajes activados ese año. El podio es por grageas ganadas${per ? " en " + per : " en toda su historia"}.</p>` +
      (anios.length ? anios.map(a => {
        const g = porAnio.get(a).map(b => ({ b, gan: ganado(b, per) })).sort((x, y) => (y.gan ?? -1) - (x.gan ?? -1));
        const tot = g.reduce((s, x) => s + (x.gan || 0), 0);
        return `<div class="caja"><h3>Camada ${a} · ${g.length} personaje${g.length === 1 ? "" : "s"} · ${fmt(tot)} ganadas · promedio ${fmt(tot / g.length)}</h3>
          <table><tbody>${g.map((x, i) => `<tr class="top${i + 1}"><td class="pos num">${i + 1}</td><td>${linkBov(x.b)} ${chipCasa(x.b)}<span class="sub">activado ${fechaTxt(x.b.activacion)}</span></td><td class="num">${fmt(x.gan)}</td><td class="num">${fmt(x.b.actuales)} <span class="sub">actuales</span></td></tr>`).join("")}</tbody></table></div>`;
      }).join("") : `<div class="vacio"><b>✧</b>No hay camadas con esos filtros.</div>`);
    enlazarFiltros(c);
  }

  // ─────────── Casas
  function tabCasas(c) {
    if (!bovedas().length) return vacioCenso(c);
    const per = pref.periodo ? +pref.periodo : null;
    const lista = filtrar(bovedas().filter(b => !b.inactivo), false);
    const datos = [...CASAS, "Sin casa"].map(k => {
      const g = lista.filter(b => casaDe(b) === k);
      const gan = g.reduce((s, b) => s + ganado(b, per), 0);
      const act = g.reduce((s, b) => s + (b.actuales || 0), 0);
      return { k, n: g.length, gan, act, prom: g.length ? gan / g.length : 0, actuales: g.filter(b => !b.exCasa).length };
    });
    const barras = (campo, titulo) => {
      const max = Math.max(1, ...datos.map(d => d[campo]));
      return `<div class="caja barras"><h3>${titulo}</h3>${[...datos].sort((a, b) => b[campo] - a[campo]).map(d => `<div class="br"><span class="bn">${esc(d.k)}</span><span class="bb"><i style="width:${d[campo] / max * 100}%;background:${COLOR_CASA[d.k]}"></i></span><span class="bv">${fmt(d[campo])}</span></div>`).join("")}</div>`;
    };
    // mes a mes del año elegido (o el más reciente)
    const anioMes = per || anios()[0];
    const tablaMes = anioMes ? `<div class="caja"><h3>Ganadas por mes · ${anioMes}</h3><div style="overflow-x:auto"><table><thead><tr><th>Casa</th>${MESES.map(m => `<th class="num">${m.slice(0, 3)}</th>`).join("")}<th class="num">Total</th></tr></thead><tbody>
      ${[...CASAS, "Sin casa"].map(k => { const v = MESES.map((_, i) => lista.filter(b => casaDe(b) === k).reduce((s, b) => s + ganadoMes(b, anioMes, i), 0)); return `<tr><td><span class="chip" style="background:${COLOR_CASA[k]}">${k}</span></td>${v.map(x => `<td class="num">${x ? fmt(x) : "·"}</td>`).join("")}<td class="num"><b>${fmt(v.reduce((a, b) => a + b, 0))}</b></td></tr>`; }).join("")}
      </tbody></table></div></div>` : "";
    c.innerHTML = filtros(c, false) +
      `<p class="nota" style="margin:-4px 0 12px">Cuenta casa actual y ex-casa juntas (la casa de origen). Sin inactivos.</p>` +
      `<div class="tarjetas">${datos.map(d => `<div class="t" style="box-shadow:inset 0 0 0 3px ${COLOR_CASA[d.k]}"><div class="tt">${esc(d.k)}</div><div class="tv">${fmt(d.gan)}</div><div class="nota">${d.n} personajes (${d.actuales} en el colegio) · prom. ${fmt(d.prom)}</div></div>`).join("")}</div>` +
      barras("gan", `Grageas ganadas${per ? " en " + per : " (toda la historia)"}`) + barras("act", "Grageas actuales (lo que tienen hoy)") + barras("prom", "Promedio ganado por personaje") + tablaMes;
    enlazarFiltros(c);
  }

  // ─────────── Jugadores (multicuentas)
  function tabJugadores(c) {
    if (!bovedas().length) return vacioCenso(c);
    const per = pref.periodo ? +pref.periodo : null;
    const grupos = agruparJugadores(bovedas().filter(b => !b.inactivo)).map(g => ({
      g, act: g.reduce((s, b) => s + (b.actuales || 0), 0), gan: g.reduce((s, b) => s + ganado(b, per), 0)
    })).sort((a, b) => b.act - a.act);
    const q = sinTildes(pref.buscar).toLowerCase().trim();
    const vis = grupos.filter(x => !q || x.g.some(b => sinTildes(b.dueno).toLowerCase().includes(q)));
    c.innerHTML = `<div class="fila">
        <label class="c">Buscar<input id="f-buscar" value="${esc(pref.buscar)}" placeholder="nombre…"></label>
        <label class="c">Ganado en<select id="f-per">${opt("", "Toda la historia", pref.periodo)}${anios().map(a => opt(a, a, pref.periodo)).join("")}</select></label></div>
      <p class="nota" style="margin:-4px 0 12px">Agrupa los personajes que se nombran entre sí en el campo «Multicuenta» del perfil. Ordenado por grageas actuales sumadas.</p>
      <table><thead><tr><th class="num">#</th><th>Personajes</th><th class="num">Actuales</th><th class="num">Ganadas${per ? " (" + per + ")" : ""}</th></tr></thead><tbody>
      ${vis.map((x, i) => `<tr class="top${i + 1}"><td class="pos num">${i + 1}</td><td>${x.g.map(b => linkBov(b) + " " + chipCasa(b)).join("<br>")}<span class="grupo-n">${x.g.length} cuenta${x.g.length === 1 ? "" : "s"}</span></td><td class="num">${fmt(x.act)}</td><td class="num">${fmt(x.gan)}</td></tr>`).join("")}
      </tbody></table>`;
    enlazarFiltros(c);
  }

  // ─────────── Mi progresión
  function tabProgresion(c) {
    const t = tidActual();
    const lista = bovedas().sort((a, b) => (a.dueno || "").localeCompare(b.dueno || ""));
    let b = censo.bovedas[pref.pjTid] || null;
    if (!b && !t) {
      if (!lista.length) return vacioCenso(c);
      b = lista[0]; pref.pjTid = b.tid;
    }
    const sel = `<label class="c">Personaje<select id="p-pj">${!censo.bovedas[pref.pjTid] && t ? opt(t, "Esta bóveda (sin leer)", t) : ""}${lista.map(x => opt(x.tid, x.dueno || x.nombreLista, pref.pjTid)).join("")}</select></label>`;
    if (!b) {
      c.innerHTML = `<div class="fila">${sel}</div><div class="vacio"><b>✧</b>Esta bóveda todavía no está en el censo.<br><br><button class="b pri" id="p-leer">Leer esta bóveda</button><p class="nota" id="p-est"></p></div>`;
      $("#p-pj").onchange = e => { pref.pjTid = e.target.value; guardarPref(); pintar(); };
      $("#p-leer").onclick = async () => {
        $("#p-leer").disabled = true;
        try {
          const item = { tid: t, num: aNumero(document.title) || 0, nombre: "", slug: (location.pathname.match(/^\/t\d+(?:p\d+)?-(.*)$/) || [])[1] || "boveda" };
          censo.bovedas[t] = await leerBoveda(item, null, "completa", (i, n, que) => { const e = ven && $("#p-est"); if (e) e.textContent = `Leyendo ${que || "página"} ${i} de ${n}…`; });
          guardarGM(K_CENSO, censo); guardarGM(K_TEMAS, temas); pintar();
        } catch (e) { const el = $("#p-est"); if (el) el.textContent = "No pude leerla: " + e.message; $("#p-leer").disabled = false; }
      };
      return;
    }
    const aniosPj = [...new Set((b.movs || []).map(m => m[1]))].sort((x, y) => y - x);
    const hoyA = new Date().getFullYear();
    if (!aniosPj.includes(hoyA)) aniosPj.unshift(hoyA);
    const ultimoConDatos = (b.movs || []).length ? b.movs[b.movs.length - 1][1] : hoyA;
    const anio = aniosPj.includes(+pref.pjAnio) && pref.pjAnioTid === b.tid ? +pref.pjAnio : ultimoConDatos;
    const metrica = METRICAS[pref.pjMetrica] ? pref.pjMetrica : "ganadas";
    const llave = `${b.tid}|${anio}`;
    const m = metas[llave] || {};
    const v = mensual(b, anio, metrica);
    let ac = 0; const acum = v.map(x => (ac += x));
    const total = ac, meta = +m.anual || 0, metaMes = +m.mensual || 0;
    const falta = Math.max(meta - total, 0), pct = meta ? total / meta : 0;
    const mesHoy = anio === hoyA ? new Date().getMonth() : -1;
    const animo = !meta ? "¡poné tu meta!" : pct >= 1 ? "¡meta cumplida! ✧" : pct >= .75 ? "¡ya casi!" : pct >= .5 ? "¡vas por la mitad!" : pct > 0 ? "¡sigue así!" : "¡a empezar!";

    c.innerHTML = `<div class="fila">${sel}
        <label class="c">Año<select id="p-anio">${aniosPj.map(a => opt(a, a, anio)).join("")}</select></label>
        <label class="c">Qué contar<select id="p-met">${Object.entries(METRICAS).map(([k, t]) => opt(k, t, metrica)).join("")}</select></label>
        <span style="flex:1"></span>
        <button class="b" id="p-releer" title="Volver a leer esta bóveda">⟲ Releer bóveda</button>
        <button class="b" id="p-copiar" title="12 números separados por tabulador, para Excel">Copiar números</button>
        <button class="b" id="p-app" title="Mandar a la app de GitHub">Enviar a la app</button></div>
      ${b.completo ? "" : `<p class="nota" style="margin:-4px 0 8px;color:#A63F74">✧ De esta bóveda solo leí la cabecera. Tocá «⟲ Releer bóveda» para traer todos sus movimientos y ver los meses.</p>`}
      <p class="nota" style="margin:-4px 0 12px">${linkBov(b)} ${chipCasa(b)} · activado ${fechaTxt(b.activacion)} · ${fmt(b.actuales)} grageas actuales · <span id="p-est">leída ${new Date(b.leido).toLocaleDateString("es-AR")}</span></p>
      ${desgloseHTML(b)}
      ${ritmoHTML(b, anio)}
      <div class="tarjetas">
        <div class="t"><div class="tt">◎ Meta anual</div><input id="p-ma" type="number" min="0" value="${m.anual ?? ""}" placeholder="0"></div>
        <div class="t"><div class="tt">▦ Meta mensual <button class="b" id="p-div" style="padding:1px 6px;font-size:10px">÷12</button></div><input id="p-mm" type="number" min="0" value="${m.mensual ?? ""}" placeholder="0"></div>
        <div class="t"><div class="tt">✧ Progreso total</div><div class="tv">${fmt(total)}</div></div>
        <div class="t ${meta && !falta ? "ok" : ""}"><div class="tt">☾ Falta p/ la meta</div><div class="tv">${meta && !falta ? "¡Superada!" : fmt(falta)}</div></div>
        <div class="t ${pct >= 1 ? "ok" : ""}"><div class="tt">↗ % completado</div><div class="tv">${Math.round(pct * 100)}%</div><div class="barra"><i style="width:${Math.min(pct, 1) * 100}%"></i></div></div>
        <div class="t" style="text-align:center;display:flex;flex-direction:column;justify-content:center"><div style="font-size:22px;color:#B18DBF">❦</div><b style="color:#A63F74">${animo}</b></div>
      </div>
      <div class="meses">${MESES.map((mn, i) => { const pm = metaMes ? v[i] / metaMes : 0; return `<div class="mes${i === mesHoy ? " hoy" : ""}"><div class="mn">${mn}</div><div class="mv">${fmt(v[i])}</div><div class="ma">acum. ${fmt(acum[i])}</div><div class="mp${pm >= 1 ? " ok" : ""}">${Math.round(pm * 100)}%</div></div>`; }).join("")}</div>
      <div class="caja">${grafico(v, acum, meta)}</div>
      ${movimientosHTML(b, anio)}`;

    const rev = $("#p-rev");
    if (rev) rev.onchange = () => { pref.movRevisar = rev.checked; guardarPref(); const y = $("#cuerpo").scrollTop; pintar(); $("#cuerpo").scrollTop = y; };
    const obj = $("#p-obj");
    if (obj) obj.onchange = () => { pref.objetivo = Math.max(0, +obj.value || 0); guardarPref(); pintar(); };
    const guardaMeta = () => { metas[llave] = { anual: $("#p-ma").value === "" ? null : +$("#p-ma").value, mensual: $("#p-mm").value === "" ? null : +$("#p-mm").value }; guardarGM(K_METAS, metas); };
    $("#p-ma").onchange = () => { guardaMeta(); pintar(); };
    $("#p-mm").onchange = () => { guardaMeta(); pintar(); };
    $("#p-div").onclick = () => { if (+$("#p-ma").value) { $("#p-mm").value = Math.round(+$("#p-ma").value / 12); guardaMeta(); pintar(); } };
    $("#p-pj").onchange = e => { pref.pjTid = e.target.value; guardarPref(); pintar(); };
    $("#p-anio").onchange = e => { pref.pjAnio = e.target.value; pref.pjAnioTid = b.tid; guardarPref(); pintar(); };
    $("#p-met").onchange = e => { pref.pjMetrica = e.target.value; guardarPref(); pintar(); };
    $("#p-copiar").onclick = () => { const txt = v.join("\t"); try { GM_setClipboard(txt, "text"); } catch (_) { navigator.clipboard && navigator.clipboard.writeText(txt); } $("#p-est").textContent = "copiado ✓"; };
    $("#p-app").onclick = () => { GM_setValue(K_ENVIO, JSON.stringify({ nombre: b.dueno, anio: String(anio), metrica, meses: v, cuando: Date.now() })); $("#p-est").textContent = "listo ✓ abrí la app y tocá «Cargar»"; };
    $("#p-releer").onclick = async () => {
      $("#p-releer").disabled = true;
      try { censo.bovedas[b.tid] = await leerBoveda({ tid: b.tid, num: b.num, nombre: b.nombreLista, slug: b.slug }, b, "movs", (i, n, que) => { const e = ven && $("#p-est"); if (e) e.textContent = `leyendo ${que || "página"} ${i} de ${n}…`; }); guardarGM(K_CENSO, censo); guardarGM(K_TEMAS, temas); pintar(); }
      catch (e) { $("#p-est").textContent = "error: " + e.message; $("#p-releer").disabled = false; }
    };
  }

  // ─────────── de dónde salió cada ingreso, con el link al mensaje que lo otorgó
  const ESTADOS = {
    ok: ["ok", "Confirmado", "El mensaje enlazado le da exactamente ese monto"],
    origen: ["", "Sin monto a la vista", "Se sabe de qué tema viene, pero el mensaje no dice cuánto le tocó (ej. «puedes agregar tu sueldo»)"],
    distinto: ["mal", "No coincide", "El mensaje enlazado dice otro monto: puede ser un error al anotar o un link equivocado"],
    texto: ["", "Sin mensaje", "No enlaza un mensaje de recompensa: el tipo sale de lo que escribió el dueño"]
  };
  const NOMBRE_INI = { veterania: "Veteranía", etapa: "Cambio de etapa", apertura: "Iniciales" };
  const paraRevisar = m => m[20] === "distinto" || m[21] === false;
  function movimientosHTML(b, anio) {
    const todos = (b.movs || []).filter(m => m[1] === anio && ((m[19] && m[19].length) || m[21] === false));
    if (!todos.length) return "";
    const conMonto = todos.filter(m => m[19]), bien = conMonto.filter(m => m[20] === "ok").length, mal = todos.filter(paraRevisar).length;
    const vis = pref.movRevisar ? todos.filter(paraRevisar) : todos;
    const link = e => { if (!e) return "—"; const x = partesEnlace(e); return `<a class="nom" target="_blank" href="/t${esc(e)}">${esc(temas[x.tid] || x.slug.replace(/-/g, " "))}</a>`; };
    const dice = m => { if (m[20] !== "distinto") return ""; const d = [...new Set((m[18] || []).map(e => b.msj && b.msj[e] && b.msj[e][2]).filter(n => n != null))]; return d.length ? `<span class="sub">el mensaje dice ${d.map(fmt).join(" y ")}</span>` : ""; };
    return `<div class="caja"><h3>De dónde salió cada ingreso de ${anio}</h3>
      <p class="nota" style="margin:0 0 8px">${bien} de ${conMonto.length} ingresos confirmados en su mensaje de recompensa.${mal ? ` ${mal} para revisar.` : ""}</p>
      <label class="k"><input type="checkbox" id="p-rev"${pref.movRevisar ? " checked" : ""}>Mostrar solo los que conviene revisar</label>
      ${vis.length ? `<div class="movs"><table><thead><tr><th>Fecha</th><th>Mensaje</th><th>Tipo</th><th class="num">Grageas</th><th>Estado</th></tr></thead><tbody>${[...vis].reverse().map(m => {
        const e = ESTADOS[m[20]], rep = m[19] || [];
        const cuenta = m[21] === false ? `<span class="est mal" title="Iniciales ± movimiento no da las actuales que anotó">La cuenta no cierra</span><span class="sub">${fmt(m[8])} ${m[5] ? "− " + fmt(m[5]) : ""} ${m[4] + m[9] ? "+ " + fmt(m[4] + m[9]) : ""} ≠ ${fmt(m[6])}</span>` : "";
        return `<tr><td>${fechaTxt([m[1], m[2], m[3]])}</td><td>${rep.length ? rep.map(r => link(r[2])).join("<br>") : "Gasto"}</td><td>${rep.map(r => esc(NOMBRE_INI[r[0]] || NOMBRE_CAT[r[0]] || r[0])).join("<br>") || "—"}</td><td class="num">${rep.length ? rep.map(r => "+" + fmt(r[1])).join("<br>") : "−" + fmt(m[5])}</td><td>${rep.length && e ? `<span class="est ${e[0]}" title="${esc(e[2])}">${e[1]}</span>${dice(m)}` : ""} ${cuenta}</td></tr>`; }).join("")}</tbody></table></div>` : `<p class="nota">Nada para revisar en ${anio} ✧</p>`}</div>`;
  }

  // ─────────── Economía: fuentes de ingreso, gastos y Puntos Legendarios
  function porCategoria(b, anio, idx) {
    const t = {};
    for (const m of b.movs || []) {
      if (anio && m[1] !== anio) continue;
      for (const [k, v] of m[idx] || []) t[k] = (t[k] || 0) + v;
    }
    return t;
  }
  // ingresos por fuente; lo que subió en totales sin un movimiento que lo explique queda «sin anotar»
  function fuentesDe(b, anio) {
    const t = porCategoria(b, anio, 13);
    const anotado = Object.values(t).reduce((a, c) => a + c, 0);
    const gan = ganado(b, anio);
    if (gan != null && gan > anotado) t.sinanotar = gan - anotado;
    return t;
  }
  const gastosDe = (b, anio) => porCategoria(b, anio, 14);

  // lo ganado (o gastado) en los últimos n meses (incluye el actual)
  function ganadoUltimos(b, n, gastos) {
    const h = new Date(); let y = h.getFullYear(), m = h.getMonth(), t = 0;
    for (let i = 0; i < n; i++) { t += gastos ? sumaPeriodo(b, y, m).menos : ganadoMes(b, y, m); if (--m < 0) { m = 11; y--; } }
    return t;
  }
  const mesesTxt = n => n < 1 ? "menos de un mes" : n < 1.5 ? "1 mes" : n < 18 ? `${Math.round(n)} meses` : `${(n / 12).toLocaleString("es-AR", { maximumFractionDigits: 1 })} años`;

  function ritmoHTML(b, anio) {
    if (!b.completo) return "";
    const vida = mesesDesde(b.activacion) || 12;
    const ventana = Math.min(12, vida);
    const ult = ganadoUltimos(b, ventana);
    const porMes = ult / ventana;
    const gastoMes = ganadoUltimos(b, ventana, true) / ventana, netoMes = porMes - gastoMes;
    const objetivo = +pref.objetivo || 0;
    const falta = Math.max(0, objetivo - (b.actuales || 0));
    const fechaEst = n => { const d = new Date(); d.setMonth(d.getMonth() + Math.ceil(n)); return `${MESES[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`; };
    let texto;
    if (!objetivo) texto = "Poné un objetivo para calcular cuánto te lleva.";
    else if (porMes <= 0) texto = `En los últimos ${ventana} meses no ganó grageas, así que no puedo calcular un ritmo.`;
    else if (!falta) texto = `Ya tiene ${fmt(b.actuales)} grageas actuales: el objetivo está cumplido ✧. Juntar ${fmt(objetivo)} desde cero le llevaría ${mesesTxt(objetivo / porMes)}.`;
    else texto = `Con sus ${fmt(b.actuales)} actuales le faltan <b>${fmt(falta)}</b>. A este ritmo las junta en <b>${mesesTxt(falta / porMes)}</b> (para ${fechaEst(falta / porMes)}), si no gasta nada. Desde cero, ${fmt(objetivo)} le llevarían ${mesesTxt(objetivo / porMes)}.<br>` +
      (netoMes > 0 ? `Si sigue gastando como hasta ahora (unas ${fmt(gastoMes)} por mes), ahorra ${fmt(netoMes)} por mes y llegaría en <b>${mesesTxt(falta / netoMes)}</b> (para ${fechaEst(falta / netoMes)}).`
                   : `Ojo: en los últimos ${ventana} meses gastó ${fmt(gastoMes)} por mes, igual o más de lo que ganó, así que gastando así no llegaría.`);
    const f = fuentesDe(b, anio);
    const totalF = Object.values(f).reduce((a, c) => a + c, 0);
    const orden = Object.entries(f).sort((x, y) => y[1] - x[1]);
    return `<div class="caja"><h3>Ritmo y objetivo</h3>
      <div class="tarjetas" style="margin:6px 0 10px">
        <div class="t"><div class="tt">Ganado últimos ${ventana} meses</div><div class="tv">${fmt(ult)}</div></div>
        <div class="t"><div class="tt">Promedio por mes</div><div class="tv">${fmt(porMes)}</div></div>
        <div class="t"><div class="tt">Por año, a este ritmo</div><div class="tv">${fmt(porMes * 12)}</div></div>
        <div class="t"><div class="tt">Gasta por mes</div><div class="tv">${fmt(gastoMes)}</div></div>
        <div class="t"><div class="tt">Quiero juntar</div><input id="p-obj" type="number" min="0" step="100" value="${objetivo || ""}" placeholder="2500"></div>
      </div>
      <p class="nota" style="margin:0;font-style:normal;color:#5B4B6E">${texto}</p></div>
      ${totalF ? `<div class="caja barras"><h3>De dónde vino lo ganado en ${anio}</h3>${orden.map(([k, v]) => `<div class="br"><span class="bn" style="width:170px">${esc(NOMBRE_CAT[k] || k)}</span><span class="bb"><i style="width:${v / orden[0][1] * 100}%;background:${k === "sinanotar" ? "#EBD5E4" : "linear-gradient(90deg,#E9B1CC,#B18DBF)"}"></i></span><span class="bv">${fmt(v)} <span class="sub" style="display:inline">${Math.round(v / totalF * 100)}%</span></span></div>`).join("")}</div>` : ""}`;
  }

  function tabEconomia(c) {
    if (!bovedas().length) return vacioCenso(c);
    const per = pref.periodo ? +pref.periodo : null;
    const lista = filtrar(bovedas().filter(b => !b.inactivo));
    const conMovs = lista.filter(b => b.completo);
    const sumar = fn => { const t = {}; conMovs.forEach(b => { for (const [k, v] of Object.entries(fn(b, per))) t[k] = (t[k] || 0) + v; }); return t; };
    const ing = sumar(fuentesDe), gas = sumar(gastosDe);
    const barras = (t, titulo) => {
      const e = Object.entries(t).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      if (!e.length) return `<div class="caja"><h3>${titulo}</h3><p class="nota">Sin datos con estos filtros.</p></div>`;
      const tot = e.reduce((a, [, v]) => a + v, 0);
      return `<div class="caja barras"><h3>${titulo} · ${fmt(tot)}</h3>${e.map(([k, v]) => `<div class="br"><span class="bn" style="width:170px">${esc(NOMBRE_CAT[k] || k)}</span><span class="bb"><i style="width:${v / e[0][1] * 100}%;background:${k === "sinanotar" ? "#EBD5E4" : "linear-gradient(90deg,#E9B1CC,#B18DBF)"}"></i></span><span class="bv">${fmt(v)} <span class="sub" style="display:inline">${Math.round(v / tot * 100)}%</span></span></div>`).join("")}</div>`;
    };
    const ranking = (clave, fn, sel, id, titulo, opciones) => {
      const rows = conMovs.map(b => { const t = fn(b, per); const tot = Object.values(t).reduce((a, v) => a + v, 0); return { b, v: t[sel] || 0, pct: tot ? (t[sel] || 0) / tot : 0 }; })
        .filter(r => r.v > 0).sort((a, b) => b.v - a.v).slice(0, 30);
      return `<div class="caja"><h3 style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${titulo}
          <select id="${id}">${opciones.map(([k, n]) => opt(k, n, sel)).join("")}</select></h3>
        ${rows.length ? `<table><tbody>${rows.map((r, i) => `<tr class="top${i + 1}"><td class="pos num">${i + 1}</td><td>${linkBov(r.b)} ${chipCasa(r.b)}</td><td class="num">${fmt(r.v)}</td><td class="num"><span class="sub">${Math.round(r.pct * 100)}% de lo suyo</span></td></tr>`).join("")}</tbody></table>` : `<p class="nota">Nadie con movimientos de este tipo${per ? " en " + per : ""}.</p>`}</div>`;
    };
    const pl = lista.filter(b => b.plTot != null || b.plAct != null).sort((a, b) => (b.plTot || 0) - (a.plTot || 0) || (b.plAct || 0) - (a.plAct || 0)).slice(0, 30);
    const faltan = lista.length - conMovs.length;
    c.innerHTML = filtros(c) +
      (faltan ? `<p class="nota" style="margin:-4px 0 10px;color:#A63F74">✧ ${faltan} bóveda${faltan === 1 ? "" : "s"} sin movimientos leídos no entran acá (Datos → «Leer movimientos»).</p>` : "") +
      `<p class="nota" style="margin:-4px 0 12px">Sale del mensaje de recompensa que enlaza cada movimiento (el tema y el subforo donde está); si no enlaza ninguno, del concepto que escribió el dueño. «Sin anotar» es lo que subió en las totales sin un movimiento que diga de dónde vino. Veteranías y cambios de etapa no cuentan.</p>` +
      `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px">
        <div>${barras(ing, `Ingresos por fuente${per ? " · " + per : ""}`)}${ranking("ing", fuentesDe, pref.ecoFuente, "e-fuente", "Quién gana más por", [...FUENTES.filter(([k]) => k !== "devoluciones").map(([k, n]) => [k, n]), ["otros", "Otros"], ["sinanotar", "Sin anotar"]])}</div>
        <div>${barras(gas, `Gastos por categoría${per ? " · " + per : ""}`)}${ranking("gas", gastosDe, pref.ecoGasto, "e-gasto", "Quién gasta más en", [...GASTOS.map(([k, n]) => [k, n]), ["otros", "Otros"]])}</div>
      </div>
      <div class="caja"><h3>Puntos Legendarios</h3>${pl.length ? `<table><thead><tr><th class="num">#</th><th>Personaje</th><th class="num">Totales</th><th class="num">Actuales</th></tr></thead><tbody>${pl.map((b, i) => `<tr class="top${i + 1}"><td class="pos num">${i + 1}</td><td>${linkBov(b)} ${chipCasa(b)}</td><td class="num">${fmt(b.plTot)}</td><td class="num">${fmt(b.plAct)}</td></tr>`).join("")}</tbody></table>` : `<p class="nota">Todavía no encontré Puntos Legendarios (salen de las cajas de PL o de la cabecera).</p>`}</div>`;
    enlazarFiltros(c);
    $("#e-fuente").onchange = e => { pref.ecoFuente = e.target.value; guardarPref(); pintar(); };
    $("#e-gasto").onchange = e => { pref.ecoGasto = e.target.value; guardarPref(); pintar(); };
  }

  function desgloseHTML(b) {
    const d = b.desglose;
    if (!d) return "";
    const it = (t, v, c, extra = "") => `<div class="t" style="background:${c}"${extra}><div class="tt">${t}</div><div class="tv">${fmt(v)}</div></div>`;
    return `<div class="caja"><h3>De dónde salen sus ${fmt(b.totales)} grageas totales</h3><div class="tarjetas" style="margin:6px 0 0">
      ${it("Apertura", d.apertura + d.otros, "#fff")}${it("Veteranías", d.vet, "#F1E8F8")}${it("Cambios de etapa", d.etapa, "#E9EDF8")}
      ${it("Sin clasificar", d.sinClasificar, d.sinClasificar ? "#FBDCE8" : "#fff", d.sinClasificar ? ' title="Correcciones que suben las totales sin decir por qué: conviene mirar la bóveda"' : "")}
      ${it("Ganado", ganado(b), "#E5F2E6")}</div></div>`;
  }

  function grafico(vals, acum, meta) {
    const W = 760, H = 240, L = 46, R = 12, T = 14, B = 28, iw = W - L - R, ih = H - T - B, paso = iw / 12;
    const max = Math.max(meta, acum[11], ...vals, 0);
    if (max <= 0) return `<p class="vacio" style="padding:30px">Todavía no hay grageas este año ✿</p>`;
    const p = Math.pow(10, Math.floor(Math.log10(max)));
    const tope = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(f => f * p).find(x => x >= max);
    const y = v => T + ih - v / tope * ih;
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Curva del año"><defs><linearGradient id="gb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E9B1CC"/><stop offset="1" stop-color="#B18DBF"/></linearGradient></defs>`;
    for (let k = 0; k <= 4; k++) { const vv = tope * k / 4; s += `<line x1="${L}" x2="${W - R}" y1="${y(vv)}" y2="${y(vv)}" stroke="#EBD5E4"/><text x="${L - 6}" y="${y(vv) + 4}" text-anchor="end" font-size="12" fill="#75628C">${vv >= 1000 ? (vv / 1000).toLocaleString("es-AR") + "k" : fmt(vv)}</text>`; }
    vals.forEach((v, i) => { const h = v / tope * ih, x = L + paso * i + paso * .22; s += `<rect x="${x}" y="${T + ih - h}" width="${paso * .56}" height="${h}" rx="5" fill="url(#gb)"><title>${MESES[i]}: ${fmt(v)}</title></rect><text x="${L + paso * i + paso / 2}" y="${H - 9}" text-anchor="middle" font-size="12" fill="#75628C">${MESES[i].slice(0, 3)}</text>`; });
    if (meta > 0) s += `<line x1="${L}" x2="${W - R}" y1="${y(meta)}" y2="${y(meta)}" stroke="#B18DBF" stroke-width="1.6" stroke-dasharray="6 5"/><text x="${W - R}" y="${y(meta) - 5}" text-anchor="end" font-size="12" fill="#A63F74">meta ${fmt(meta)}</text>`;
    s += `<polyline points="${acum.map((v, i) => `${L + paso * i + paso / 2},${y(v)}`).join(" ")}" fill="none" stroke="#5B4B6E" stroke-width="2.4" stroke-linejoin="round"/>`;
    acum.forEach((v, i) => s += `<circle cx="${L + paso * i + paso / 2}" cy="${y(v)}" r="3.6" fill="#fff" stroke="#5B4B6E" stroke-width="2"><title>Acumulado a ${MESES[i]}: ${fmt(v)}</title></circle>`);
    return s + `</svg><p class="nota" style="text-align:center">barras: grageas del mes · línea: acumulado · punteada: meta anual</p>`;
  }

  // ─────────── Datos (actualizar / exportar)
  function tabDatos(c) {
    const n = bovedas().length;
    c.innerHTML = `
      <div class="caja"><h3>Actualizar el censo</h3>
        <p class="nota" style="margin:0 0 10px"><b>Actualizar</b> lee solo la cabecera y el perfil de cada bóveda (la primera página): alcanza para el ranking, lo ganado en toda la historia, camadas, casas, jugadores e inactivos. Tarda un minuto más o menos.<br>
        <b>Leer movimientos</b> recorre además todas las páginas para tener lo ganado por año y por mes (filtros por año, tabla mes a mes, Mi progresión). La primera vez tarda bastante; después solo lee las páginas nuevas. Si lo cortás, sigue desde donde quedó.</p>
        <label class="k"><input type="checkbox" id="d-ver"${pref.verificar ? " checked" : ""}><span><b>Abrir los mensajes de recompensas</b> al leer movimientos. Entra a cada mensaje enlazado, busca al personaje y su monto, y de ahí saca de dónde vino cada gragea. Cada mensaje se abre una sola vez.</span></label>
        <div class="fila" style="margin:0">
          <button class="b pri" id="d-act">✧ Actualizar</button>
          <button class="b" id="d-movs" title="Lee todas las páginas de cada bóveda (solo las nuevas si ya se leyeron)">▦ Leer movimientos (por año y mes)</button>
          <button class="b" id="d-todo" title="Vuelve a leer todas las páginas de todas las bóvedas">⟲ Releer todo desde cero</button>
          <button class="b" id="d-cancel" disabled>Detener</button>
        </div>
        <div class="prog"><i id="d-bar"></i></div>
        <p class="nota" id="d-est">${n ? `${n} bóvedas en el censo · ${bovedas().filter(b => b.inactivo).length} inactivas · ${bovedas().filter(b => b.completo).length} con movimientos leídos · última actualización ${censo.actualizado ? new Date(censo.actualizado).toLocaleString("es-AR") : "—"}` : "Todavía no hay datos."}</p>
        <div id="d-err" class="err"></div>
      </div>
      <div class="caja"><h3>Exportar</h3>
        <div class="fila" style="margin:0"><button class="b" id="d-csv" ${n ? "" : "disabled"}>⇩ CSV (para Excel)</button><button class="b" id="d-json" ${n ? "" : "disabled"}>⇩ JSON (copia completa)</button><button class="b" id="d-imp">⇧ Importar JSON</button><input type="file" id="d-file" accept=".json,application/json" hidden></div>
        <p class="nota">El CSV trae una fila por personaje con sus datos de perfil y lo ganado/gastado de cada año.</p>
      </div>
      <div class="caja"><h3>Ojo con</h3><p class="nota" style="margin:0">Iniciales, totales y actuales salen de la cabecera de la bóveda; si no tiene, del último post. Las iniciales incluyen la apertura, la veteranía y los cambios de etapa: nada de eso cuenta como ganado. Si la cabecera trae el desglose «Generales», eso es lo ganado. En «toda la historia», ganadas = totales − iniciales y gastadas = totales − actuales. En un año, se suman los «+» y «−» de los posts de ese año (la veteranía no cuenta como ganada). «Ganado / mes de vida» = (totales − iniciales) ÷ meses desde la activación. Casa, activación, raza, etapa y multicuentas salen del mini-perfil del dueño.</p></div>`;
    if (escaneo) { $("#d-act").disabled = $("#d-movs").disabled = $("#d-todo").disabled = true; $("#d-cancel").disabled = false; }
    $("#d-ver").onchange = e => { pref.verificar = e.target.checked; guardarPref(); };
    $("#d-act").onclick = () => escanear("rapida");
    $("#d-movs").onclick = () => escanear("movs");
    $("#d-todo").onclick = () => escanear("completa");
    $("#d-cancel").onclick = () => { if (escaneo) escaneo.cancelar = true; };
    $("#d-csv").onclick = exportarCSV;
    $("#d-json").onclick = () => descargar(`censo-bovedas-${hoyISO()}.json`, JSON.stringify({ ...censo, temas }), "application/json");
    $("#d-imp").onclick = () => $("#d-file").click();
    $("#d-file").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { const d = JSON.parse(await f.text()); if (!d || typeof d.bovedas !== "object") throw 0; Object.assign(temas, d.temas); delete d.temas; guardarGM(K_TEMAS, temas); censo = d; guardarGM(K_CENSO, censo); pintar(); }
      catch (_) { $("#d-est").textContent = "Ese archivo no es una copia del censo."; }
    };
  }

  async function escanear(modo) {
    if (escaneo) return;
    escaneo = { cancelar: false, errores: [], inicio: Date.now() };
    const est = t => { const e = ven && $("#d-est"); if (e) e.textContent = t; };
    const bar = p => { const e = ven && $("#d-bar"); if (e) e.style.width = (p * 100).toFixed(1) + "%"; };
    if (ven) pintar();
    try {
      est("Leyendo la Lista de Bóvedas…");
      const lista = await leerLista();
      censo.lista = lista;
      // primero las nunca leídas, después las leídas hace más tiempo (así, si se corta, se retoma solo)
      const cuando = it => { const b = censo.bovedas[it.tid]; return !b ? 0 : (modo !== "rapida" && (!b.completo || b.v !== VERSION_LECTURA)) ? 1 : b.leido || 2; };
      const orden = [...lista].sort((a, b) => cuando(a) - cuando(b));
      for (let i = 0; i < orden.length; i++) {
        if (escaneo.cancelar) { est(`Detenido en ${i} de ${orden.length}. Lo leído quedó guardado.`); break; }
        const it = orden[i];
        bar(i / orden.length);
        try {
          const previo = censo.bovedas[it.tid];
          censo.bovedas[it.tid] = await leerBoveda(it, previo, modo, (p, n, que) => est(`(${i + 1}/${orden.length}) ${it.nombre} · ${que || "página"} ${p} de ${n}`), () => escaneo.cancelar);
          est(`(${i + 1}/${orden.length}) ${it.nombre} ✓`);
          guardarGM(K_CENSO, censo); guardarGM(K_TEMAS, temas);
        } catch (e) { if (e.sesion) throw e; escaneo.errores.push(`${it.nombre}: ${e.message}`); }
        await dormir(PAUSA_MS);
        if (i === orden.length - 1) { bar(1); est(`¡Listo! ${orden.length - escaneo.errores.length} de ${orden.length} bóvedas leídas ✧`); }
      }
      censo.actualizado = Date.now();
      guardarGM(K_CENSO, censo);
    } catch (e) { est("Se cortó la lectura: " + e.message + ". Lo leído quedó guardado."); }
    const errs = escaneo.errores;
    escaneo = null;
    if (ven && pref.tab === "datos") {
      const msg = $("#d-est").textContent; pintar(); $("#d-est").textContent = msg;
      if (errs.length) $("#d-err").innerHTML = "No pude leer:<br>" + errs.map(esc).join("<br>");
    }
  }

  const hoyISO = () => new Date().toISOString().slice(0, 10);
  function descargar(nombre, texto, tipo) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: tipo }));
    a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function exportarCSV() {
    const as = anios().sort((a, b) => a - b);
    const cab = ["Bóveda", "Personaje", "Casa", "Ex-casa", "Inactivo", "Activación", "Raza", "Etapa", "Curso", "Facción", "Multicuenta", "Iniciales", "Apertura", "Veteranías", "Cambios de etapa", "Sin clasificar", "Actuales", "Totales", "Último movimiento", ...as.flatMap(a => [`Ganadas ${a}`, `Gastadas ${a}`]), "Ganadas (historia)", "Gastadas (historia)", ...FUENTES.filter(([k]) => k !== "devoluciones").map(([, n]) => `Ganado: ${n}`), "Ganado: Otros", "Ganado: Sin anotar", ...GASTOS.map(([, n]) => `Gastado: ${n}`), "Gastado: Otros", "PL actuales", "PL totales", "Link"];
    const q = v => { const s = String(v ?? ""); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const filasCsv = bovedas().sort((a, b) => (b.actuales || 0) - (a.actuales || 0)).map(b => [
      b.num, b.dueno, casaDe(b), b.exCasa ? "sí" : "", b.inactivo ? "sí" : "", fechaTxt(b.activacion), b.raza, b.etapa, b.curso, b.faccion, b.multicuenta,
      b.iniciales, ...(b.desglose ? [b.desglose.apertura + b.desglose.otros, b.desglose.vet, b.desglose.etapa, b.desglose.sinClasificar] : ["", "", "", ""]), b.actuales, b.totales, fechaTxt(b.ultimoMov), ...as.flatMap(a => [ganadoMes(b, a, null), sumaPeriodo(b, a).menos]), ganado(b), gastado(b), ...(() => { const f = fuentesDe(b), g = gastosDe(b); return [...FUENTES.filter(([k]) => k !== "devoluciones").map(([k]) => f[k] || 0), f.otros || 0, f.sinanotar || 0, ...GASTOS.map(([k]) => g[k] || 0), g.otros || 0]; })(), b.plAct ?? "", b.plTot ?? "",
      location.origin + `/t${b.tid}-${b.slug || "boveda"}`].map(q).join(";"));
    descargar(`censo-bovedas-${hoyISO()}.csv`, "﻿" + [cab.map(q).join(";"), ...filasCsv].join("\r\n"), "text/csv;charset=utf-8");
  }

  // ─────────────────────────── lado app de GitHub ───────────────────────────
  function panelApp() {
    let envio;
    try { envio = JSON.parse(GM_getValue(K_ENVIO, "null")); } catch (_) { envio = null; }
    if (!envio || !Array.isArray(envio.meses) || envio.meses.length !== 12) return;
    let estado;
    try { estado = JSON.parse(localStorage.getItem(CLAVE_APP)); } catch (_) { estado = null; }
    const pj = estado && Array.isArray(estado.personajes) ? estado.personajes.find(p => (p.nombre || "").trim().toLowerCase() === envio.nombre.trim().toLowerCase()) : null;
    const total = envio.meses.reduce((a, b) => a + b, 0);
    const host = document.createElement("div"); document.body.appendChild(host);
    const r = host.attachShadow({ mode: "open" });
    r.innerHTML = `<style>.bn{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:99999;width:min(94vw,560px);background:#FCEFC7;color:#5C4433;border:1.5px solid #B08968;border-radius:14px;padding:12px 14px;box-shadow:0 12px 30px rgba(92,68,51,.25);font:500 13.5px/1.4 Quicksand,system-ui,sans-serif;display:flex;flex-direction:column;gap:8px}button{font:700 12.5px Quicksand,system-ui,sans-serif;border:1.5px solid #E6D7C3;background:#fff;color:#5C4433;border-radius:10px;padding:7px 12px;cursor:pointer;margin-right:6px}button.p{background:#C3E6D6}.n{font-size:11.5px;color:#7A5C43;font-style:italic}</style>
      <div class="bn"><div>✿ Datos de la bóveda para <b>${esc(envio.nombre)}</b> · ${esc(envio.anio)} — ${esc(METRICAS[envio.metrica] || "")}: <b>${fmt(total)}</b></div>
      ${pj ? "" : `<div class="n">No existe un personaje con ese nombre: se va a crear.</div>`}
      <div><button class="p" id="si">Cargar</button><button id="no">Descartar</button></div></div>`;
    r.getElementById("no").onclick = () => { GM_deleteValue(K_ENVIO); host.remove(); };
    r.getElementById("si").onclick = () => {
      if (!estado || !Array.isArray(estado.personajes)) estado = { version: 1, activo: null, personajes: [] };
      let p = pj;
      if (!p) {
        p = { id: Math.random().toString(36).slice(2, 10), nombre: envio.nombre, lema: "", anioActivo: envio.anio, anios: {} };
        const vacio = estado.personajes.length === 1 && estado.personajes[0].nombre === "Mi personaje" &&
          Object.values(estado.personajes[0].anios || {}).every(a => a.metaAnual == null && a.metaMensual == null && a.meses.every(v => v == null));
        if (vacio) estado.personajes = [];
        estado.personajes.push(p);
      }
      if (!p.anios[envio.anio]) p.anios[envio.anio] = { metaAnual: null, metaMensual: null, meses: Array(12).fill(null) };
      p.anios[envio.anio].meses = envio.meses.map(v => v || null);
      p.anioActivo = envio.anio; estado.activo = p.id;
      localStorage.setItem(CLAVE_APP, JSON.stringify(estado));
      GM_deleteValue(K_ENVIO); location.reload();
    };
  }

  // ─────────────────────────── arranque ───────────────────────────
  if (location.hostname.includes("foroactivo.com")) montar();
  else if (location.hostname.endsWith("github.io") && document.getElementById("meses") && /progresi[oó]n de personaje/i.test(document.title)) panelApp();

  // para pruebas
  window.__censoAvadense = { leerLista, leerBoveda, leerMovimiento, aNumero, leerFechaPost, agruparJugadores, abrir, leerCaja, montosDe, reconocedor, categoriaMensaje, repartir, totalLinea };
})();
