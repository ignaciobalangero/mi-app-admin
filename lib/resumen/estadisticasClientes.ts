import {
  clasificarProductoStock,
  type ProductoStockLike,
} from "@/lib/ventasStockProducto";
import { trabajoSinReparacion } from "@/lib/trabajosFiltros";

export type FilaCliente = {
  cliente: string;
  cantidad: number;
};

export type ConteosMes = {
  reparaciones: FilaCliente[];
  repuestos: FilaCliente[];
  accesorios: FilaCliente[];
  telefonos: FilaCliente[];
};

const ESTADOS_REPARACION = new Set(["REPARADO", "ENTREGADO", "PAGADO"]);

export function mesHoy(): string {
  const hoy = new Date();
  return `${String(hoy.getMonth() + 1).padStart(2, "0")}-${hoy.getFullYear()}`;
}

export function anioHoy(): string {
  return String(new Date().getFullYear());
}

/** "03-2026" → valor de <input type="month">. */
export function mesAInput(mes: string): string {
  const [mm, yyyy] = mes.split("-");
  if (!mm || !yyyy) return "";
  return `${yyyy}-${mm.padStart(2, "0")}`;
}

export function inputAMes(valor: string): string | null {
  const [yyyy, mm] = String(valor || "").split("-");
  const mes = Number(mm);
  const anio = Number(yyyy);
  if (!mes || mes > 12 || !anio) return null;
  return `${String(mes).padStart(2, "0")}-${anio}`;
}

/** Fecha guardada como d/m/aaaa (o dd/mm/aa). */
export function mesAnioFechaAR(fecha: string): string | null {
  const partes = String(fecha || "").trim().split("/");
  if (partes.length !== 3) return null;
  const mesNum = parseInt(partes[1], 10);
  if (!mesNum || mesNum > 12) return null;
  let anio = partes[2].trim();
  if (anio.length === 2) anio = `20${anio}`;
  if (!anio) return null;
  return `${String(mesNum).padStart(2, "0")}-${anio}`;
}

function nombreCliente(raw: unknown): string {
  const nombre = String(raw ?? "").trim();
  return nombre || "Sin cliente";
}

export function agruparPorCliente(pares: { cliente: string; cantidad: number }[]): FilaCliente[] {
  const map = new Map<string, number>();
  for (const par of pares) {
    const cantidad = Number(par.cantidad) || 0;
    if (cantidad <= 0) continue;
    const cliente = nombreCliente(par.cliente);
    map.set(cliente, (map.get(cliente) || 0) + cantidad);
  }
  return Array.from(map.entries())
    .map(([cliente, cantidad]) => ({ cliente, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad || a.cliente.localeCompare(b.cliente, "es"));
}

/** Los primeros puestos y el resto sumado en Otros, para que la torta se lea. */
export function tortaTop(filas: FilaCliente[], tope = 7): FilaCliente[] {
  const ordenadas = [...filas].sort(
    (a, b) => b.cantidad - a.cantidad || a.cliente.localeCompare(b.cliente, "es")
  );
  if (ordenadas.length <= tope) return ordenadas;
  const top = ordenadas.slice(0, tope);
  const resto = ordenadas.slice(tope).reduce((suma, fila) => suma + fila.cantidad, 0);
  if (resto > 0) top.push({ cliente: "Otros", cantidad: resto });
  return top;
}

export function totalFilas(filas: FilaCliente[]): number {
  return filas.reduce((suma, fila) => suma + fila.cantidad, 0);
}

function rubroLinea(
  producto: Record<string, unknown>,
  tipoVenta: string
): "telefono" | "repuesto" | "accesorio" | null {
  const tipo = String(producto.tipo ?? "").toLowerCase();
  const categoria = String(producto.categoria ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (tipoVenta === "telefono" || tipo === "telefono" || categoria === "telefono") return "telefono";
  return clasificarProductoStock(producto as ProductoStockLike);
}

export function contarVenta(data: Record<string, unknown>): {
  repuestos: { cliente: string; cantidad: number }[];
  accesorios: { cliente: string; cantidad: number }[];
  telefonos: { cliente: string; cantidad: number }[];
} {
  const cliente = nombreCliente(data.cliente);
  const tipoVenta = String(data.tipo ?? "").toLowerCase();
  const productos = Array.isArray(data.productos) ? data.productos : [];
  const repuestos: { cliente: string; cantidad: number }[] = [];
  const accesorios: { cliente: string; cantidad: number }[] = [];
  const telefonos: { cliente: string; cantidad: number }[] = [];

  if (tipoVenta === "telefono" && productos.length === 0) {
    telefonos.push({ cliente, cantidad: 1 });
    return { repuestos, accesorios, telefonos };
  }

  for (const raw of productos) {
    const producto = raw as Record<string, unknown>;
    const cantidad = Number(producto.cantidad ?? 1) || 0;
    if (cantidad <= 0) continue;
    const rubro = rubroLinea(producto, tipoVenta);
    const par = { cliente, cantidad };
    if (rubro === "telefono") telefonos.push(par);
    else if (rubro === "repuesto") repuestos.push(par);
    else if (rubro === "accesorio") accesorios.push(par);
  }

  return { repuestos, accesorios, telefonos };
}

/** Una reparación terminada en ese mes (misma fecha que el resumen de ganancias). */
export function reparacionDelMes(
  data: Record<string, unknown>,
  mes: string
): { cliente: string; cantidad: number } | null {
  if (!ESTADOS_REPARACION.has(String(data.estado || ""))) return null;
  if (mesAnioFechaAR(String(data.fechaModificacion || "")) !== mes) return null;
  return { cliente: nombreCliente(data.cliente), cantidad: 1 };
}

/** Una reparación terminada en ese año, con la misma fecha del mes. */
export function reparacionDelAnio(
  data: Record<string, unknown>,
  anio: string
): { cliente: string; cantidad: number } | null {
  if (!ESTADOS_REPARACION.has(String(data.estado || ""))) return null;
  const mes = mesAnioFechaAR(String(data.fechaModificacion || ""));
  if (!mes || mes.split("-")[1] !== anio) return null;
  return { cliente: nombreCliente(data.cliente), cantidad: 1 };
}

export type AgruparOrdenes = "dia" | "semana" | "mes" | "diaSemana";

export type FilaOrden = {
  clave: string;
  etiqueta: string;
  cantidad: number;
};

const DIAS_SEMANA = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function fechaValida(anio: number, mes: number, dia: number): Date | null {
  if (!anio || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const fecha = new Date(anio, mes - 1, dia);
  if (fecha.getFullYear() !== anio || fecha.getMonth() !== mes - 1 || fecha.getDate() !== dia) return null;
  return fecha;
}

function fechaDesdeCampo(raw: unknown): Date | null {
  if (raw && typeof raw === "object" && typeof (raw as { toDate?: unknown }).toDate === "function") {
    const fecha = (raw as { toDate: () => Date }).toDate();
    if (fecha instanceof Date && !Number.isNaN(fecha.getTime())) {
      return new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
    }
  }

  const texto = String(raw ?? "").trim();
  const ar = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (ar) {
    let anio = Number(ar[3]);
    if (anio < 100) anio += 2000;
    return fechaValida(anio, Number(ar[2]), Number(ar[1]));
  }

  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return fechaValida(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  return null;
}

/** Fecha de ingreso de la orden: d/m/aaaa, ISO o Timestamp. */
export function fechaIngresoTrabajo(data: Record<string, unknown>): Date | null {
  return fechaDesdeCampo(data.fecha);
}

/** Fecha del último cambio de estado. */
export function fechaEstadoTrabajo(data: Record<string, unknown>): Date | null {
  return fechaDesdeCampo(data.fechaModificacion) || fechaDesdeCampo(data.fecha);
}

function inicioSemana(fecha: Date): Date {
  const copia = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  const dia = copia.getDay();
  const diff = dia === 0 ? -6 : 1 - dia;
  copia.setDate(copia.getDate() + diff);
  return copia;
}

function claveDia(fecha: Date): string {
  return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}-${String(fecha.getDate()).padStart(2, "0")}`;
}

function etiquetaDia(fecha: Date): string {
  return `${String(fecha.getDate()).padStart(2, "0")}/${String(fecha.getMonth() + 1).padStart(2, "0")}`;
}

function etiquetaSemana(inicio: Date): string {
  const fin = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + 6);
  return `${etiquetaDia(inicio)}–${etiquetaDia(fin)}`;
}

function enPeriodo(fecha: Date, periodo: "mes" | "anio", mes: string, anio: string): boolean {
  if (periodo === "anio") return String(fecha.getFullYear()) === anio;
  const [mm, yyyy] = mes.split("-");
  return fecha.getFullYear() === Number(yyyy) && fecha.getMonth() + 1 === Number(mm);
}

function diasDelMes(mes: string): Date[] {
  const [mm, yyyy] = mes.split("-");
  const mesNum = Number(mm);
  const anioNum = Number(yyyy);
  if (!mesNum || !anioNum) return [];
  const ultimo = new Date(anioNum, mesNum, 0).getDate();
  return Array.from({ length: ultimo }, (_, i) => new Date(anioNum, mesNum - 1, i + 1));
}

function semanasDelPeriodo(periodo: "mes" | "anio", mes: string, anio: string): Date[] {
  const inicio =
    periodo === "anio"
      ? new Date(Number(anio), 0, 1)
      : new Date(Number(mes.split("-")[1]), Number(mes.split("-")[0]) - 1, 1);
  const fin =
    periodo === "anio"
      ? new Date(Number(anio), 11, 31)
      : new Date(Number(mes.split("-")[1]), Number(mes.split("-")[0]), 0);
  const semanas: Date[] = [];
  const cursor = inicioSemana(inicio);
  while (cursor <= fin) {
    semanas.push(new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()));
    cursor.setDate(cursor.getDate() + 7);
  }
  return semanas;
}

/** Órdenes ingresadas en el período, agrupadas para ver qué días entra más trabajo. */
export function agruparOrdenesIngresadas(
  trabajos: Record<string, unknown>[],
  opts: { periodo: "mes" | "anio"; mes: string; anio: string; agrupar: AgruparOrdenes }
): { filas: FilaOrden[]; total: number; pico: FilaOrden | null } {
  const conteo = new Map<string, number>();
  let total = 0;
  const anioMeses = opts.periodo === "anio" ? opts.anio : opts.mes.split("-")[1];

  for (const trabajo of trabajos) {
    const fecha = fechaIngresoTrabajo(trabajo);
    if (!fecha) continue;
    if (enPeriodo(fecha, opts.periodo, opts.mes, opts.anio)) total += 1;

    const entraAlGrupo =
      opts.agrupar === "mes"
        ? String(fecha.getFullYear()) === anioMeses
        : enPeriodo(fecha, opts.periodo, opts.mes, opts.anio);
    if (!entraAlGrupo) continue;

    let clave = "";
    if (opts.agrupar === "dia") clave = claveDia(fecha);
    else if (opts.agrupar === "semana") clave = claveDia(inicioSemana(fecha));
    else if (opts.agrupar === "mes") {
      clave = `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}`;
    } else {
      clave = String(fecha.getDay());
    }
    conteo.set(clave, (conteo.get(clave) || 0) + 1);
  }

  let filas: FilaOrden[] = [];
  if (opts.agrupar === "dia") {
    if (opts.periodo === "mes") {
      filas = diasDelMes(opts.mes).map((fecha) => {
        const clave = claveDia(fecha);
        return { clave, etiqueta: etiquetaDia(fecha), cantidad: conteo.get(clave) || 0 };
      });
    } else {
      filas = Array.from(conteo.entries())
        .map(([clave, cantidad]) => {
          const [, mes, dia] = clave.split("-");
          return { clave, etiqueta: `${dia}/${mes}`, cantidad };
        })
        .sort((a, b) => b.cantidad - a.cantidad || a.clave.localeCompare(b.clave))
        .slice(0, 20);
    }
  } else if (opts.agrupar === "semana") {
    filas = semanasDelPeriodo(opts.periodo, opts.mes, opts.anio).map((inicio) => {
      const clave = claveDia(inicio);
      return { clave, etiqueta: etiquetaSemana(inicio), cantidad: conteo.get(clave) || 0 };
    });
  } else if (opts.agrupar === "mes") {
    const anio = opts.periodo === "anio" ? opts.anio : opts.mes.split("-")[1];
    filas = MESES_CORTOS.map((nombre, i) => {
      const clave = `${anio}-${String(i + 1).padStart(2, "0")}`;
      return { clave, etiqueta: nombre, cantidad: conteo.get(clave) || 0 };
    });
  } else {
    filas = [1, 2, 3, 4, 5, 6, 0].map((dia) => ({
      clave: String(dia),
      etiqueta: DIAS_SEMANA[dia],
      cantidad: conteo.get(String(dia)) || 0,
    }));
  }

  const pico = filas.reduce<FilaOrden | null>((mejor, fila) => {
    if (fila.cantidad <= 0) return mejor;
    if (!mejor || fila.cantidad > mejor.cantidad) return fila;
    return mejor;
  }, null);

  return { filas, total, pico };
}

export type FilaEstado = {
  clave: string;
  etiqueta: string;
  reparados: number;
  entregados: number;
};

function estadoTrabajo(data: Record<string, unknown>): string {
  return String(data.estado || "").trim().toUpperCase();
}

function esSinReparacion(data: Record<string, unknown>): boolean {
  return trabajoSinReparacion({
    estado: String(data.estado || ""),
    sinReparacion: data.sinReparacion === true,
  });
}

function claveAgrupada(fecha: Date, agrupar: AgruparOrdenes): string {
  if (agrupar === "dia") return claveDia(fecha);
  if (agrupar === "semana") return claveDia(inicioSemana(fecha));
  if (agrupar === "mes") return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, "0")}`;
  return String(fecha.getDay());
}

function filasVacias(
  opts: { periodo: "mes" | "anio"; mes: string; anio: string; agrupar: AgruparOrdenes },
  claves: Iterable<string>
): { clave: string; etiqueta: string }[] {
  if (opts.agrupar === "dia") {
    if (opts.periodo === "mes") {
      return diasDelMes(opts.mes).map((fecha) => ({ clave: claveDia(fecha), etiqueta: etiquetaDia(fecha) }));
    }
    return Array.from(claves)
      .map((clave) => {
        const [, mes, dia] = clave.split("-");
        return { clave, etiqueta: `${dia}/${mes}` };
      })
      .sort((a, b) => a.clave.localeCompare(b.clave));
  }
  if (opts.agrupar === "semana") {
    return semanasDelPeriodo(opts.periodo, opts.mes, opts.anio).map((inicio) => ({
      clave: claveDia(inicio),
      etiqueta: etiquetaSemana(inicio),
    }));
  }
  if (opts.agrupar === "mes") {
    const anio = opts.periodo === "anio" ? opts.anio : opts.mes.split("-")[1];
    return MESES_CORTOS.map((nombre, i) => ({
      clave: `${anio}-${String(i + 1).padStart(2, "0")}`,
      etiqueta: nombre,
    }));
  }
  return [1, 2, 3, 4, 5, 6, 0].map((dia) => ({
    clave: String(dia),
    etiqueta: DIAS_SEMANA[dia],
  }));
}

/**
 * Celulares reparados o entregados por día.
 * Reparado: quedó reparado, entregado o pagado, salvo sin reparación.
 * Entregado: quedó entregado o pagado.
 * La fecha es la del último cambio de estado.
 */
export function agruparReparadosEntregados(
  trabajos: Record<string, unknown>[],
  opts: { periodo: "mes" | "anio"; mes: string; anio: string; agrupar: AgruparOrdenes }
): { filas: FilaEstado[]; totalReparados: number; totalEntregados: number } {
  const reparados = new Map<string, number>();
  const entregados = new Map<string, number>();
  let totalReparados = 0;
  let totalEntregados = 0;
  const anioMeses = opts.periodo === "anio" ? opts.anio : opts.mes.split("-")[1];

  for (const trabajo of trabajos) {
    const fecha = fechaEstadoTrabajo(trabajo);
    if (!fecha) continue;
    const estado = estadoTrabajo(trabajo);
    const reparado =
      !esSinReparacion(trabajo) && (estado === "REPARADO" || estado === "ENTREGADO" || estado === "PAGADO");
    const entregado = estado === "ENTREGADO" || estado === "PAGADO";
    if (!reparado && !entregado) continue;

    if (enPeriodo(fecha, opts.periodo, opts.mes, opts.anio)) {
      if (reparado) totalReparados += 1;
      if (entregado) totalEntregados += 1;
    }

    const entraAlGrupo =
      opts.agrupar === "mes"
        ? String(fecha.getFullYear()) === anioMeses
        : enPeriodo(fecha, opts.periodo, opts.mes, opts.anio);
    if (!entraAlGrupo) continue;

    const clave = claveAgrupada(fecha, opts.agrupar);
    if (reparado) reparados.set(clave, (reparados.get(clave) || 0) + 1);
    if (entregado) entregados.set(clave, (entregados.get(clave) || 0) + 1);
  }

  const claves = new Set(Array.from(reparados.keys()).concat(Array.from(entregados.keys())));
  let base = filasVacias(opts, claves);
  if (opts.agrupar === "dia" && opts.periodo === "anio") {
    base = base
      .map((fila) => ({
        ...fila,
        total: (reparados.get(fila.clave) || 0) + (entregados.get(fila.clave) || 0),
      }))
      .sort((a, b) => b.total - a.total || a.clave.localeCompare(b.clave))
      .slice(0, 20)
      .map(({ clave, etiqueta }) => ({ clave, etiqueta }));
  }

  const filas = base.map((fila) => ({
    clave: fila.clave,
    etiqueta: fila.etiqueta,
    reparados: reparados.get(fila.clave) || 0,
    entregados: entregados.get(fila.clave) || 0,
  }));

  return { filas, totalReparados, totalEntregados };
}
