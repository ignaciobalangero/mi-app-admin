import {
  clasificarProductoStock,
  type ProductoStockLike,
} from "@/lib/ventasStockProducto";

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
