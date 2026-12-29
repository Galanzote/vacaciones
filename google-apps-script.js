/**
 * Vacaciones 2027: servidor sobre una planilla de Google Sheets.
 * Pegar completo en la planilla > Extensiones > Apps Script (reemplaza el contenido de Código.gs).
 * Ver LEEME.md para instalarlo.
 *
 * Reglas que se revisan aquí (nadie puede saltárselas desde el navegador):
 *   - período 07/12/2026 al 31/12/2027
 *   - máximo 21 días corridos (3 semanas) por solicitud
 *   - dos personas pueden coincidir solo en el 30% de cada solicitud, y nunca 3 el mismo día
 *   - el gerente (columna Gerente = SI) no cuenta para los cruces
 *   - no superar los días que tiene cada trabajador
 *   - cada trabajador solo carga y cambia SUS fechas, con su PIN
 *   - solo el administrador crea trabajadores, sus días y sus PIN
 */

const PERIODO_INICIO = '2026-12-07';
const PERIODO_FIN = '2027-12-31';
const MAX_CORRIDOS = 21;
const MAX_CRUCE = 0.3;   // parte de cada solicitud que puede coincidir con otra persona
const PIN_MAX_INTENTOS = 5;
const ADMIN_MAX_INTENTOS = 10;
const BLOQUEO_MS = 15 * 60 * 1000;

const HOJA_TRAB = 'Trabajadores';
const HOJA_VAC = 'Vacaciones';
// Columnas: las visibles primero; las de seguridad quedan ocultas.
const COL_TRAB = ['ID', 'Nombre', 'Días que tiene', 'Usados', 'Quedan', 'PIN (cifrado)', 'Sal', 'Intentos', 'Bloqueado hasta', 'Gerente'];
const COL_VAC = ['ID', 'Trabajador ID', 'Trabajador', 'Desde', 'Hasta', 'Días descontados', 'Actualizado', 'Por'];

/* ---------- Ejecutar UNA vez desde el editor: crea y ordena las hojas ---------- */
function instalar() {
  const t = hoja_(HOJA_TRAB, COL_TRAB);
  const v = hoja_(HOJA_VAC, COL_VAC);
  t.hideColumns(1); t.hideColumns(6, 4);
  v.hideColumns(1, 2);
  t.getRange(1, 10).setValue('Gerente');
  t.getRange('C:E').setNumberFormat('0.#');
  v.getRange('D:E').setNumberFormat('dd/mm/yyyy');
  v.getRange('G:G').setNumberFormat('dd/mm/yyyy hh:mm');
  const hoja1 = SpreadsheetApp.getActive().getSheetByName('Hoja 1') || SpreadsheetApp.getActive().getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0 && SpreadsheetApp.getActive().getSheets().length > 2) SpreadsheetApp.getActive().deleteSheet(hoja1);
  if (!PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD')) {
    Logger.log('FALTA: agrega la propiedad ADMIN_PASSWORD en Configuración del proyecto > Propiedades del script.');
  } else {
    Logger.log('Listo. Ahora: Implementar > Nueva implementación > Aplicación web.');
  }
}

/* ---------- Entrada web ---------- */
function doGet(e) {
  return responder_(() => {
    const accion = (e && e.parameter && e.parameter.action) || 'data';
    if (accion !== 'data') throw fallo_('Acción no encontrada.');
    return datos_();
  });
}

function doPost(e) {
  return responder_(() => {
    let d;
    try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { throw fallo_('Solicitud inválida.'); }
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw fallo_('El sistema está ocupado. Intenta de nuevo en unos segundos.');
    try { return accion_(d); } finally { lock.releaseLock(); }
  });
}

function responder_(fn) {
  let out;
  try { out = Object.assign({ ok: true }, fn() || {}); }
  catch (x) { out = { error: x.msgUsuario || 'Error interno: ' + x.message }; console.error(x); }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function fallo_(m) { const e = new Error(m); e.msgUsuario = m; return e; }

/* ---------- Acciones ---------- */
function accion_(d) {
  const a = String(d.action || '');
  const esAdmin = !!d.adminKey;

  if (a === 'admin_login') { exigirAdmin_(d.adminKey); return {}; }
  if (a === 'worker_login') { exigirTrabajador_(d.worker_id, d.pin); return {}; }

  if (a === 'vac_save' || a === 'vac_delete') {
    let wid, por;
    if (esAdmin) { exigirAdmin_(d.adminKey); wid = String(d.worker_id || ''); por = 'Administrador'; }
    else { const w = exigirTrabajador_(d.worker_id, d.pin); wid = w.id; por = w.name; }
    const id = String(d.id || '');
    const vacs = vacaciones_();
    const actual = id ? vacs.find(v => v.id === id) : null;
    if (id && !actual) throw fallo_('Esa solicitud ya no existe.');
    if (actual && !esAdmin && actual.wid !== wid) throw fallo_('Esa solicitud no es tuya.');
    const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA_VAC);

    if (a === 'vac_delete') {
      if (!actual) throw fallo_('Falta la solicitud.');
      hoja.deleteRow(actual.fila);
      return {};
    }
    const s = String(d.s || ''), e = String(d.e || '');
    const trab = trabajadores_();
    const n = validar_(trab, vacs, wid, s, e, id);
    const w = trab.find(x => x.id === wid);
    const fila = [actual ? actual.id : Utilities.getUuid(), wid, w.name, aFecha_(s), aFecha_(e), n, new Date(), por];
    if (actual) hoja.getRange(actual.fila, 1, 1, fila.length).setValues([fila]);
    else hoja.appendRow(fila);
    return {};
  }

  // Desde aquí, solo administrador.
  exigirAdmin_(d.adminKey);

  if (a === 'worker_save') {
    const id = String(d.id || '');
    const name = String(d.name || '').trim().replace(/\s+/g, ' ');
    const days = Math.round(Number(d.days) * 10) / 10;
    const pin = String(d.pin || '').trim();
    if (!name || name.length > 60) throw fallo_('El nombre debe tener entre 1 y 60 caracteres.');
    if (!(days >= 0 && days <= 365)) throw fallo_('La cantidad de días no es válida.');
    if (pin && !/^\d{4}$/.test(pin)) throw fallo_('El PIN debe tener 4 dígitos.');
    const trab = trabajadores_();
    if (trab.some(w => w.id !== id && w.name.toLowerCase() === name.toLowerCase())) throw fallo_('Ya existe un trabajador con ese nombre.');
    const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA_TRAB);
    if (!id) {
      if (!pin) throw fallo_('Asigna un PIN de 4 dígitos al trabajador.');
      const sal = Utilities.getUuid();
      hoja.appendRow([Utilities.getUuid(), name, days, '', '', hashPin_(pin, sal), sal, 0, '', d.manager ? 'SI' : '']);
      formulas_(hoja, hoja.getLastRow());
    } else {
      const w = trab.find(x => x.id === id);
      if (!w) throw fallo_('Trabajador no encontrado.');
      hoja.getRange(w.fila, 2, 1, 2).setValues([[name, days]]);
      if (d.manager !== undefined) hoja.getRange(w.fila, 10).setValue(d.manager ? 'SI' : '');
      if (pin) {
        const sal = Utilities.getUuid();
        hoja.getRange(w.fila, 6, 1, 4).setValues([[hashPin_(pin, sal), sal, 0, '']]);
      }
      if (name !== w.name) {
        const hv = SpreadsheetApp.getActive().getSheetByName(HOJA_VAC);
        vacaciones_().filter(v => v.wid === id).forEach(v => hv.getRange(v.fila, 3).setValue(name));
      }
    }
    return {};
  }

  if (a === 'worker_delete') {
    const id = String(d.id || '');
    const hv = SpreadsheetApp.getActive().getSheetByName(HOJA_VAC);
    vacaciones_().filter(v => v.wid === id).sort((x, y) => y.fila - x.fila).forEach(v => hv.deleteRow(v.fila));
    const w = trabajadores_().find(x => x.id === id);
    if (w) SpreadsheetApp.getActive().getSheetByName(HOJA_TRAB).deleteRow(w.fila);
    return {};
  }

  if (a === 'set_mode') {
    const m = String(d.mode || '');
    if (m !== 'habiles' && m !== 'corridos') throw fallo_('Modo no válido.');
    PropertiesService.getScriptProperties().setProperty('MODO', m);
    const hv = SpreadsheetApp.getActive().getSheetByName(HOJA_VAC);
    vacaciones_().forEach(v => hv.getRange(v.fila, 6).setValue(contar_(v.s, v.e, m)));
    return {};
  }

  throw fallo_('Acción no encontrada.');
}

function datos_() {
  return {
    mode: modo_(),
    workers: trabajadores_().map(w => ({ id: w.id, name: w.name, days: w.days, manager: w.gerente })).sort((a, b) => a.name.localeCompare(b.name, 'es')),
    vacations: vacaciones_().map(v => ({ id: v.id, worker_id: v.wid, s: v.s, e: v.e })).sort((a, b) => a.s < b.s ? -1 : 1)
  };
}

/* ---------- Accesos ---------- */
function exigirAdmin_(clave) {
  const p = PropertiesService.getScriptProperties();
  const pass = p.getProperty('ADMIN_PASSWORD') || '';
  if (pass.length < 8) throw fallo_('Falta configurar la contraseña de administrador (mínimo 8 caracteres) en las propiedades del script.');
  if (Number(p.getProperty('ADMIN_BLOQUEO') || 0) > Date.now()) throw fallo_('Demasiados intentos fallidos. Espera 15 minutos.');
  if (String(clave || '') !== pass) {
    const n = Number(p.getProperty('ADMIN_INTENTOS') || 0) + 1;
    if (n >= ADMIN_MAX_INTENTOS) { p.setProperty('ADMIN_BLOQUEO', String(Date.now() + BLOQUEO_MS)); p.setProperty('ADMIN_INTENTOS', '0'); }
    else p.setProperty('ADMIN_INTENTOS', String(n));
    throw fallo_('Contraseña de administrador incorrecta.');
  }
  p.setProperty('ADMIN_INTENTOS', '0');
}

function exigirTrabajador_(id, pin) {
  const w = trabajadores_().find(x => x.id === String(id || ''));
  if (!w) throw fallo_('Trabajador no encontrado.');
  if (w.bloqueo > Date.now()) throw fallo_('Demasiados intentos fallidos. Espera 15 minutos o pide al administrador que te asigne otro PIN.');
  const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA_TRAB);
  if (hashPin_(String(pin || ''), w.sal) !== w.hash) {
    const n = w.intentos + 1;
    hoja.getRange(w.fila, 8, 1, 2).setValues(n >= PIN_MAX_INTENTOS ? [[0, new Date(Date.now() + BLOQUEO_MS)]] : [[n, '']]);
    throw fallo_('PIN incorrecto.');
  }
  if (w.intentos) hoja.getRange(w.fila, 8, 1, 2).setValues([[0, '']]);
  return w;
}

function hashPin_(pin, sal) {
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + ':' + pin, Utilities.Charset.UTF_8);
  return Utilities.base64Encode(b);
}

/* ---------- Reglas ---------- */
function validar_(trab, vacs, wid, s, e, saltar) {
  if (!fechaValida_(s) || !fechaValida_(e)) throw fallo_('Indica fechas válidas de inicio y término.');
  if (e < s) throw fallo_('La fecha de término es anterior al inicio.');
  if (s < PERIODO_INICIO || e > PERIODO_FIN) throw fallo_('Las fechas deben estar entre el 7 dic 2026 y el 31 dic 2027.');
  const cal = Math.round((aFecha_(e) - aFecha_(s)) / 864e5) + 1;
  if (cal > MAX_CORRIDOS) throw fallo_('Son ' + cal + ' días corridos: el tope es 3 semanas (21 días corridos).');
  const w = trab.find(x => x.id === wid);
  if (!w) throw fallo_('Trabajador no encontrado.');
  if (trab.length < 2) throw fallo_('Debe haber al menos 2 trabajadores para que siempre quede alguien en el trabajo.');
  const m = modo_();
  const n = contar_(s, e, m);
  if (n === 0) throw fallo_('El rango no incluye días que descontar.');
  revisarCruces_(trab, vacs, wid, s, e, saltar);
  const usados = vacs.filter(v => v.wid === wid && v.id !== saltar).reduce((a, v) => a + contar_(v.s, v.e, m), 0);
  const quedan = Math.round((w.days - usados) * 10) / 10;
  if (n > quedan) throw fallo_(w.name + ' tiene ' + quedan + ' día(s) disponibles y esta solicitud usa ' + n + '.');
  return n;
}

// Como máximo 2 personas fuera el mismo día, y solo el 30% de cada solicitud puede coincidir con otra.
// El gerente queda fuera de esta regla: elige cualquier fecha y sus vacaciones no bloquean a los demás.
function revisarCruces_(trab, vacs, wid, s, e, saltar) {
  const esGerente = id => trab.some(x => x.id === id && x.gerente);
  const nombre = id => { const q = trab.find(x => x.id === id); return q ? q.name : 'otra persona'; };
  const propia = vacs.find(v => v.wid === wid && v.id !== saltar && v.s <= e && v.e >= s);
  if (propia) throw fallo_('Ya tiene vacaciones del ' + corta_(propia.s) + ' al ' + corta_(propia.e) + '.');
  if (esGerente(wid)) return;
  vacs = vacs.filter(v => !esGerente(v.wid));
  const otras = vacs.filter(v => v.id !== saltar && v.s <= e && v.e >= s);
  const largo = largo_(s, e), max = Math.floor(largo * MAX_CRUCE);
  let compartidos = 0;
  for (let d = aFecha_(s), fin = aFecha_(e); d <= fin; d.setDate(d.getDate() + 1)) {
    const k = iso_(d), quienes = otras.filter(v => v.s <= k && v.e >= k);
    if (quienes.length >= 2) throw fallo_('El ' + corta_(k) + ' ya hay 2 personas de vacaciones: nunca pueden faltar 3 a la vez.');
    if (quienes.length) compartidos++;
  }
  if (compartidos > max) {
    const nombres = otras.map(v => nombre(v.wid)).filter((x, i, a) => a.indexOf(x) === i).join(' y ');
    throw fallo_('Coincide ' + compartidos + ' día(s) con ' + nombres + '. Solo puede coincidir el 30% de la solicitud: ' + max + ' de ' + largo + ' días.');
  }
  otras.forEach(o => {
    const lo = largo_(o.s, o.e), mo = Math.floor(lo * MAX_CRUCE);
    let so = 0;
    for (let d = aFecha_(o.s), fin = aFecha_(o.e); d <= fin; d.setDate(d.getDate() + 1)) {
      const k = iso_(d);
      if ((k >= s && k <= e) || vacs.some(v => v.id !== o.id && v.id !== saltar && v.s <= k && v.e >= k)) so++;
    }
    if (so > mo) throw fallo_('Las vacaciones de ' + nombre(o.wid) + ' (' + corta_(o.s) + ' al ' + corta_(o.e) + ') quedarían con ' + so + ' día(s) compartidos. Para esa solicitud el máximo es ' + mo + ' (30% de ' + lo + ' días).');
  });
}
function largo_(s, e) { return Math.round((aFecha_(e) - aFecha_(s)) / 864e5) + 1; }
function iso_(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }

function contar_(s, e, m) {
  let n = 0;
  for (let d = aFecha_(s), fin = aFecha_(e); d <= fin; d.setDate(d.getDate() + 1)) {
    const k = d.getDay();
    if (m === 'corridos' || (k > 0 && k < 6)) n++;
  }
  return n;
}

/* ---------- Hojas ---------- */
function hoja_(nombre, cols) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(nombre);
  if (!sh) sh = ss.insertSheet(nombre);
  if (sh.getLastRow() === 0) {
    sh.appendRow(cols);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, cols.length).setFontWeight('bold');
  }
  return sh;
}

function formulas_(hoja, fila) {
  hoja.getRange(fila, 4).setFormula('=SUMIF(Vacaciones!B:B,A' + fila + ',Vacaciones!F:F)');
  hoja.getRange(fila, 5).setFormula('=C' + fila + '-D' + fila);
}

function filas_(nombre, cols) {
  const sh = hoja_(nombre, cols);
  const n = sh.getLastRow();
  if (n < 2) return [];
  return sh.getRange(2, 1, n - 1, cols.length).getValues().map((r, i) => ({ r: r, fila: i + 2 })).filter(x => x.r[0]);
}

function trabajadores_() {
  return filas_(HOJA_TRAB, COL_TRAB).map(x => ({
    id: String(x.r[0]), name: String(x.r[1]), days: Number(x.r[2]) || 0,
    hash: String(x.r[5]), sal: String(x.r[6]), intentos: Number(x.r[7]) || 0,
    bloqueo: x.r[8] instanceof Date ? x.r[8].getTime() : 0,
    gerente: /^s[i\u00ed]$/i.test(String(x.r[9]).trim()), fila: x.fila
  }));
}

function vacaciones_() {
  return filas_(HOJA_VAC, COL_VAC).map(x => ({ id: String(x.r[0]), wid: String(x.r[1]), s: aTexto_(x.r[3]), e: aTexto_(x.r[4]), fila: x.fila }));
}

function modo_() { return PropertiesService.getScriptProperties().getProperty('MODO') || 'habiles'; }

/* ---------- Fechas ---------- */
function fechaValida_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}
function aFecha_(s) { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function aTexto_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const t = String(v).trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return t.slice(0, 10);
}
function corta_(s) { const p = s.split('-'); return p[2] + '/' + p[1] + '/' + p[0].slice(2); }
