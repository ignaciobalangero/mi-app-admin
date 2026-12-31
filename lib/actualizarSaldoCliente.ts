import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
  type DocumentReference,
  type Transaction,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { creditoCuentaDePago, impactoPagoEditado } from "@/lib/ventas/pagoDualHelpers";
import {
  normalizeMonedaCuenta,
  totalesVentasPorMoneda,
} from "@/app/clientes/[nombreCliente]/ventasMonedaHelpers";

/**
 * Limpieza mínima para comparar el MISMO nombre:
 * - NBSP → espacio normal
 * - trim de bordes
 * NO cambia mayúsculas ni tildes (así no se confunde con otro cliente).
 */
export function limpiarNombreClienteExacto(s: string): string {
  return String(s ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Comparación estable para asociar ventas/pagos a una ficha (ignora mayúsculas y espacios raros). */
export function nombresClienteEquivalentes(a: string, b: string): boolean {
  const na = limpiarNombreClienteExacto(a).toLowerCase();
  const nb = limpiarNombreClienteExacto(b).toLowerCase();
  return Boolean(na && nb && na === nb);
}

type ClienteRef = {
  ref: DocumentReference<DocumentData>;
  data: DocumentData;
};

async function encontrarClienteParaSaldo(
  negocioID: string,
  nombreCliente: string,
  clienteId?: string
): Promise<ClienteRef | null> {
  const nombre = limpiarNombreClienteExacto(nombreCliente);
  const id = String(clienteId ?? "").trim();

  // 1) Por ID solo si el nombre del doc coincide (o la venta no trae nombre).
  // Evita actualizar otro cliente si quedó un clienteId viejo en el formulario.
  if (negocioID && id) {
    const snap = await getDoc(doc(db, `negocios/${negocioID}/clientes/${id}`));
    if (snap.exists()) {
      const data = snap.data();
      const nombreDoc = limpiarNombreClienteExacto(String(data.nombre ?? ""));
      if (!nombre || !nombreDoc || nombreDoc === nombre) {
        return { ref: snap.ref, data };
      }
      console.warn(
        `[saldo] clienteId=${id} es "${nombreDoc}" pero la venta dice "${nombre}"; busco por nombre.`
      );
    }
  }

  if (!negocioID || !nombre) return null;

  // 2) Nombre exacto (tras limpiar espacios)
  const exactSnap = await getDocs(
    query(
      collection(db, `negocios/${negocioID}/clientes`),
      where("nombre", "==", nombre),
      limit(1)
    )
  );
  if (!exactSnap.empty) {
    const d = exactSnap.docs[0];
    return { ref: d.ref, data: d.data() };
  }

  // 3) Mismo nombre con espacios raros / mayúsculas distintas
  const todosSnap = await getDocs(collection(db, `negocios/${negocioID}/clientes`));
  const hit = todosSnap.docs.find((d) =>
    nombresClienteEquivalentes(String(d.data()?.nombre ?? ""), nombre)
  );
  if (!hit) return null;
  return { ref: hit.ref, data: hit.data() };
}

export type ResultadoActualizarSaldo = {
  ok: boolean;
  motivo?: "sin_datos" | "no_encontrado" | "error";
  detalle?: string;
};

/** Deuda de una venta en cuenta corriente (misma lógica que recalcular saldos). */
export function deudaVentaPorMoneda(venta: {
  productos?: unknown[];
  total?: number;
  totalARS?: number;
  totalUSD?: number;
  moneda?: string;
}): { totalARS: number; totalUSD: number } {
  const productos = venta?.productos;
  if (Array.isArray(productos) && productos.length > 0) {
    const desdeLineas = totalesVentasPorMoneda(productos as Parameters<typeof totalesVentasPorMoneda>[0]);
    if (desdeLineas.totalARS > 0 || desdeLineas.totalUSD > 0) {
      return desdeLineas;
    }
  }

  const totalARS = Number(venta?.totalARS ?? 0);
  const totalUSD = Number(venta?.totalUSD ?? 0);
  if (totalARS > 0 || totalUSD > 0) {
    return { totalARS, totalUSD };
  }

  const total = Number(venta?.total || 0);
  if (total > 0) {
    const moneda = normalizeMonedaCuenta(venta?.moneda);
    if (moneda === "USD") return { totalARS: 0, totalUSD: total };
    return { totalARS: total, totalUSD: 0 };
  }

  return { totalARS: 0, totalUSD: 0 };
}

export function textoFalloSaldo(nombre: string, motivo?: string, detalle?: string): string {
  if (motivo === "no_encontrado" || motivo === "sin_datos") {
    return `No encontré al cliente "${nombre}" en la agenda. No guardé el cambio, así la cuenta no queda desfasada. El nombre tiene que ser el de la ficha.`;
  }
  return `No pude actualizar la cuenta de "${nombre}". ${detalle || "Reintentá."}`.trim();
}

/**
 * Mueve el saldo con increment, para que otro cobro al mismo tiempo no lo pise,
 * y en la misma operación escribe lo que pase `escribir`. Si no hay ficha, no escribe nada.
 * `escribir` solo puede hacer escrituras: los get van antes.
 */
export async function conSaldoCliente(
  negocioID: string,
  nombreCliente: string,
  sumarARS: number,
  sumarUSD: number,
  escribir: (tx: Transaction) => void,
  clienteId?: string
): Promise<ResultadoActualizarSaldo> {
  const nombre = limpiarNombreClienteExacto(nombreCliente);
  const id = String(clienteId ?? "").trim();
  const mueve = sumarARS !== 0 || sumarUSD !== 0;
  if (!negocioID || (mueve && !nombre && !id)) return { ok: false, motivo: "sin_datos" };

  const cliente = mueve ? await encontrarClienteParaSaldo(negocioID, nombre, id) : null;
  if (mueve && !cliente) {
    console.warn(`Cliente no encontrado para saldo: "${nombre}" id=${id || "—"}`);
    return { ok: false, motivo: "no_encontrado" };
  }

  try {
    await runTransaction(db, async (tx) => {
      if (cliente && mueve) {
        tx.update(cliente.ref, {
          saldoARS: increment(Number(sumarARS)),
          saldoUSD: increment(Number(sumarUSD)),
          ultimaActualizacion: serverTimestamp(),
        });
      }
      escribir(tx);
    });
    return { ok: true };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    console.error(`Error actualizando saldo de ${nombre || id}:`, error);
    return { ok: false, motivo: "error", detalle };
  }
}

/**
 * Pago de una orden: el comprobante, el estado PAGADO y el saldo se escriben juntos.
 * Lee el trabajo adentro de la operación, así no suma la deuda dos veces si ya estaba entregado.
 * Si no está la ficha, no guarda nada.
 */
export async function registrarPagoOrden(args: {
  negocioID: string;
  trabajoId: string;
  nombreCliente: string;
  monto: number;
  monedaPago: string;
  pago: DocumentData;
  pagoProveedor?: DocumentData | null;
}): Promise<ResultadoActualizarSaldo & { pagoId?: string }> {
  const negocioID = args.negocioID;
  const trabajoId = String(args.trabajoId || "").trim();
  const nombre = limpiarNombreClienteExacto(args.nombreCliente);
  const monto = Number(args.monto);
  const monedaPago = String(args.monedaPago || "ARS").trim().toUpperCase() === "USD" ? "USD" : "ARS";
  if (!negocioID || !trabajoId || !nombre || !Number.isFinite(monto) || monto <= 0) {
    return { ok: false, motivo: "sin_datos" };
  }

  const cliente = await encontrarClienteParaSaldo(negocioID, nombre);
  if (!cliente) {
    console.warn(`Cliente no encontrado para pago de orden: "${nombre}"`);
    return { ok: false, motivo: "no_encontrado" };
  }

  const pagoRef = doc(collection(db, `negocios/${negocioID}/pagos`));
  const trabajoRef = doc(db, `negocios/${negocioID}/trabajos/${trabajoId}`);
  const proveedorRef = args.pagoProveedor
    ? doc(collection(db, `negocios/${negocioID}/pagosProveedores`))
    : null;

  try {
    await runTransaction(db, async (tx) => {
      const trabajoSnap = await tx.get(trabajoRef);
      const clienteSnap = await tx.get(cliente.ref);
      if (!trabajoSnap.exists()) throw new Error("El trabajo no existe");
      if (!clienteSnap.exists()) throw new Error("Cliente no encontrado");

      const data = trabajoSnap.data() || {};
      const estado = String(data.estado || "").trim().toUpperCase();
      const yaEnCuenta = estado === "ENTREGADO" || estado === "PAGADO";
      const precio = Number(data.precio ?? 0);
      const monedaTrabajo = String(data.moneda || "ARS").trim().toUpperCase() === "USD" ? "USD" : "ARS";

      let deltaARS = monedaPago === "ARS" ? -monto : 0;
      let deltaUSD = monedaPago === "USD" ? -monto : 0;
      if (!yaEnCuenta && Number.isFinite(precio) && precio > 0) {
        if (monedaTrabajo === "USD") deltaUSD += precio;
        else deltaARS += precio;
      }

      tx.update(cliente.ref, {
        saldoARS: increment(deltaARS),
        saldoUSD: increment(deltaUSD),
        ultimaActualizacion: serverTimestamp(),
      });
      tx.set(pagoRef, args.pago);
      tx.update(trabajoRef, {
        estado: "PAGADO",
        estadoCuentaCorriente: "PAGADO",
        fechaModificacion: new Date().toLocaleDateString("es-AR"),
      });
      if (proveedorRef && args.pagoProveedor) tx.set(proveedorRef, args.pagoProveedor);
    });
    return { ok: true, pagoId: pagoRef.id };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    console.error(`Error registrando pago de orden ${trabajoId}:`, error);
    if (detalle === "Cliente no encontrado") return { ok: false, motivo: "no_encontrado", detalle };
    return { ok: false, motivo: "error", detalle };
  }
}

/** Suma (o resta) ARS/USD al saldo del cliente en Firebase. */
export async function actualizarSaldoClienteNegocioDetalle(
  negocioID: string,
  nombreCliente: string,
  sumarARS: number,
  sumarUSD: number,
  clienteId?: string
): Promise<ResultadoActualizarSaldo> {
  const nombre = limpiarNombreClienteExacto(nombreCliente);
  const id = String(clienteId ?? "").trim();
  if (!negocioID || (!nombre && !id)) return { ok: false, motivo: "sin_datos" };
  if (sumarARS === 0 && sumarUSD === 0) return { ok: true };

  try {
    const cliente = await encontrarClienteParaSaldo(negocioID, nombre, id);
    if (!cliente) {
      console.warn(`Cliente no encontrado para saldo: "${nombre}" id=${id || "—"}`);
      return { ok: false, motivo: "no_encontrado" };
    }

    const nombreDoc = limpiarNombreClienteExacto(String(cliente.data.nombre ?? nombre));

    // increment() evita pisar saldos si hay varios ajustes seguidos (venta + pagos).
    await updateDoc(cliente.ref, {
      saldoARS: increment(Number(sumarARS)),
      saldoUSD: increment(Number(sumarUSD)),
      ultimaActualizacion: serverTimestamp(),
    });

    console.log(
      `[saldo] ${nombreDoc}: ARS ${sumarARS >= 0 ? "+" : ""}${sumarARS}, USD ${sumarUSD >= 0 ? "+" : ""}${sumarUSD}`
    );
    return { ok: true };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    console.error(`Error actualizando saldo de ${nombre || id}:`, error);
    return { ok: false, motivo: "error", detalle };
  }
}

export async function actualizarSaldoClienteNegocio(
  negocioID: string,
  nombreCliente: string,
  sumarARS: number,
  sumarUSD: number,
  clienteId?: string
): Promise<boolean> {
  const r = await actualizarSaldoClienteNegocioDetalle(
    negocioID,
    nombreCliente,
    sumarARS,
    sumarUSD,
    clienteId
  );
  return r.ok;
}

/** Ajusta cuenta corriente al editar una venta (resta lo viejo, suma lo nuevo). */
export async function ajustarSaldoPorEdicionVenta(
  negocioID: string,
  clienteAnterior: string,
  clienteNuevo: string,
  ventaAnterior: Parameters<typeof deudaVentaPorMoneda>[0],
  productosNuevos: unknown[],
  clienteIdAnterior?: string,
  clienteIdNuevo?: string
): Promise<void> {
  const viejo = deudaVentaPorMoneda(ventaAnterior);
  const nuevo = totalesVentasPorMoneda(
    productosNuevos as Parameters<typeof totalesVentasPorMoneda>[0]
  );

  const ant = limpiarNombreClienteExacto(clienteAnterior);
  const neu = limpiarNombreClienteExacto(clienteNuevo);
  const idAnt = String(clienteIdAnterior ?? "").trim();
  const idNeu = String(clienteIdNuevo ?? "").trim();
  const mismoCliente =
    (idAnt && idNeu && idAnt === idNeu) || (!!ant && !!neu && ant === neu);
  const deltaARS = nuevo.totalARS - viejo.totalARS;
  const deltaUSD = nuevo.totalUSD - viejo.totalUSD;

  console.log("[editar venta → saldo]", {
    cliente: neu || ant,
    idNeu: idNeu || "—",
    viejo,
    nuevo,
    deltaARS,
    deltaUSD,
  });

  const mensajeFalloSaldo = (nombre: string, r: ResultadoActualizarSaldo) => {
    if (r.motivo === "error") {
      return `No se pudo actualizar la cuenta corriente de "${nombre}": ${r.detalle || "error desconocido"}.`;
    }
    return `No se encontró el cliente "${nombre}" en Clientes con ese nombre exacto. Revisá mayúsculas/tildes o renombrá la venta al nombre tal cual está en Clientes.`;
  };

  if (mismoCliente) {
    if (deltaARS === 0 && deltaUSD === 0) return;
    const r = await actualizarSaldoClienteNegocioDetalle(
      negocioID,
      neu || ant,
      deltaARS,
      deltaUSD,
      idNeu || idAnt || undefined
    );
    if (!r.ok) throw new Error(mensajeFalloSaldo(neu || ant, r));
    return;
  }

  if (ant || idAnt) {
    const rAnt = await actualizarSaldoClienteNegocioDetalle(
      negocioID,
      ant,
      -viejo.totalARS,
      -viejo.totalUSD,
      idAnt || undefined
    );
    if (!rAnt.ok) throw new Error(mensajeFalloSaldo(ant || idAnt, rAnt));
  }
  if (neu || idNeu) {
    const rNeu = await actualizarSaldoClienteNegocioDetalle(
      negocioID,
      neu,
      nuevo.totalARS,
      nuevo.totalUSD,
      idNeu || undefined
    );
    if (!rNeu.ok) throw new Error(mensajeFalloSaldo(neu || idNeu, rNeu));
  }
}

/** Pagos al guardar la venta (campo embebido `pago`), si no hay docs en `pagos`. */
export function pagosEmbebidosDeVenta(venta: {
  pago?: {
    monto?: number | null;
    montoUSD?: number | null;
  };
}): { totalARS: number; totalUSD: number } {
  const pago = venta?.pago;
  if (!pago) return { totalARS: 0, totalUSD: 0 };

  const montoARS = Number(pago.monto ?? 0);
  const montoUSD = Number(pago.montoUSD ?? 0);
  return {
    totalARS: montoARS > 0 ? montoARS : 0,
    totalUSD: montoUSD > 0 ? montoUSD : 0,
  };
}

/** Suma pagos en colección `pagos` vinculados por nroVenta. */
export async function pagosColeccionDeVenta(
  negocioID: string,
  nroVenta: string,
  nombreCliente?: string
): Promise<{ totalARS: number; totalUSD: number }> {
  const nro = String(nroVenta ?? "").trim();
  if (!negocioID || !nro) return { totalARS: 0, totalUSD: 0 };

  const snap = await getDocs(
    query(collection(db, `negocios/${negocioID}/pagos`), where("nroVenta", "==", nro))
  );

  const cliente = String(nombreCliente ?? "").trim();
  let totalARS = 0;
  let totalUSD = 0;

  for (const d of snap.docs) {
    const data = d.data();
    if (cliente && String(data.cliente ?? "").trim() !== cliente) continue;
    const credito = creditoCuentaDePago({
      monto: data.monto,
      montoUSD: data.montoUSD,
      detallesPago: data.detallesPago,
    });
    totalARS += credito.ars;
    totalUSD += credito.usd;
  }

  return { totalARS, totalUSD };
}

/**
 * Revierte la deuda de la venta en cuenta corriente (devolución de productos).
 *
 * Importante: NO se anulan los pagos. Si la venta estaba pagada, al sacar la deuda
 * queda saldo a favor (mismo criterio que al borrar un ítem de una venta mixta).
 * Los docs en `pagos` se dejan para que historial y cuenta corriente coincidan.
 */
export async function revertirSaldoPorEliminarVenta(
  negocioID: string,
  venta: Parameters<typeof deudaVentaPorMoneda>[0] & {
    cliente?: string;
    clienteId?: string;
    nroVenta?: string;
    pago?: { monto?: number | null; montoUSD?: number | null };
  }
): Promise<void> {
  const nombre = limpiarNombreClienteExacto(venta?.cliente ?? "");
  const clienteId = String(venta?.clienteId ?? "").trim();
  if (!negocioID) {
    throw new Error("Sin negocio para ajustar cuenta corriente.");
  }
  if (!nombre && !clienteId) {
    throw new Error("La venta no tiene cliente; no se puede ajustar cuenta corriente.");
  }

  const deuda = deudaVentaPorMoneda(venta);
  const deltaARS = -deuda.totalARS;
  const deltaUSD = -deuda.totalUSD;

  console.log("[eliminar venta → saldo]", {
    cliente: nombre,
    clienteId: clienteId || "—",
    deuda,
    deltaARS,
    deltaUSD,
    nota: "Solo se revierte la deuda; los pagos quedan como crédito a favor",
  });

  if (deltaARS === 0 && deltaUSD === 0) {
    console.warn("[eliminar venta → saldo] Deuda en 0; no hay nada que acreditar.");
    return;
  }

  const r = await actualizarSaldoClienteNegocioDetalle(
    negocioID,
    nombre,
    deltaARS,
    deltaUSD,
    clienteId
  );
  if (r.ok) return;

  // Si no está en Clientes: al guardar la venta el saldo tampoco se había sumado.
  // No frenamos el borrado (como antes); el historial se corrige al sacar la venta.
  if (r.motivo === "no_encontrado") {
    console.warn(
      `[eliminar venta → saldo] Cliente "${nombre}" no encontrado en Clientes; se elimina la venta igual.`
    );
    return;
  }

  throw new Error(
    r.motivo === "error"
      ? `No se pudo actualizar la cuenta corriente de "${nombre || clienteId}": ${r.detalle || "error desconocido"}.`
      : `No se pudo actualizar la cuenta corriente de "${nombre || clienteId}".`
  );
}

function mismoClientePago(docCliente: unknown, nombreCliente?: string): boolean {
  const esperado = limpiarNombreClienteExacto(nombreCliente ?? "").toLowerCase();
  if (!esperado) return true;
  const actual = limpiarNombreClienteExacto(String(docCliente ?? "")).toLowerCase();
  if (!actual) return true;
  return actual === esperado;
}

function clavesNroVenta(raw: unknown): Array<string | number> {
  const texto = String(raw ?? "").trim();
  if (!texto) return [];
  const claves = new Set<string | number>([texto]);
  const n = Number(texto);
  if (!Number.isNaN(n)) {
    claves.add(n);
    claves.add(String(n));
    claves.add(String(n).padStart(5, "0"));
  }
  return Array.from(claves);
}

export type PagoDeVenta = {
  id: string;
  ref: DocumentReference;
  monto: number;
  montoUSD: number;
  forma: string;
  moneda: string;
  fecha: string;
  observaciones: string;
  tipoPago: string;
  excluirDeCaja: boolean;
  detallesPago: {
    tipo?: string;
    montoUSDEquivalente?: number;
    [key: string]: unknown;
  } | null;
};

function fechaPagoTexto(fecha: unknown): string {
  if (typeof fecha === "string") return fecha;
  if (
    fecha &&
    typeof fecha === "object" &&
    "toDate" in fecha &&
    typeof (fecha as { toDate: () => Date }).toDate === "function"
  ) {
    const d = (fecha as { toDate: () => Date }).toDate();
    if (!Number.isNaN(d.getTime())) return d.toLocaleDateString("es-AR");
  }
  return "";
}

/** Pagos de la venta: por nro (texto o número) y, si existe, por ventaId. */
export async function listarPagosDeVenta(
  negocioID: string,
  nroVenta: unknown,
  nombreCliente?: string,
  ventaId?: string
): Promise<PagoDeVenta[]> {
  if (!negocioID) return [];
  const encontrados = new Map<string, PagoDeVenta>();

  const guardar = (id: string, ref: DocumentReference, data: DocumentData) => {
    if (!mismoClientePago(data.cliente, nombreCliente)) return;
    const det =
      data.detallesPago && typeof data.detallesPago === "object"
        ? (data.detallesPago as PagoDeVenta["detallesPago"])
        : null;
    encontrados.set(id, {
      id,
      ref,
      monto: Number(data.monto ?? 0) || 0,
      montoUSD: Number(data.montoUSD ?? 0) || 0,
      forma: String(data.forma || data.formaPago || ""),
      moneda: String(data.moneda || ""),
      fecha: fechaPagoTexto(data.fecha),
      observaciones: String(data.observaciones || ""),
      tipoPago: String(data.tipoPago || ""),
      excluirDeCaja: Boolean(data.excluirDeCaja),
      detallesPago: det,
    });
  };

  const col = collection(db, `negocios/${negocioID}/pagos`);
  for (const clave of clavesNroVenta(nroVenta)) {
    const snap = await getDocs(query(col, where("nroVenta", "==", clave)));
    snap.docs.forEach((d) => guardar(d.id, d.ref, d.data()));
  }

  const idVenta = String(ventaId ?? "").trim();
  if (idVenta) {
    const snap = await getDocs(query(col, where("ventaId", "==", idVenta)));
    snap.docs.forEach((d) => guardar(d.id, d.ref, d.data()));
  }

  return Array.from(encontrados.values());
}

/** Borra documentos en `pagos` asociados a la venta (después de revertir saldo). */
export async function eliminarPagosAsociadosAVenta(
  negocioID: string,
  nroVenta: string,
  nombreCliente?: string,
  ventaId?: string
): Promise<void> {
  const pagos = await listarPagosDeVenta(negocioID, nroVenta, nombreCliente, ventaId);
  await Promise.all(pagos.map((p) => deleteDoc(p.ref)));
}

/**
 * Edita un pago y mueve la cuenta en la misma operación:
 * deshace el impacto viejo, aplica el nuevo y recién ahí guarda el documento.
 * Si falta la ficha, no escribe nada.
 */
export async function guardarEdicionPagoConSaldo(opts: {
  negocioID: string;
  pagoId: string;
  cliente: string;
  moneda: "ARS" | "USD";
  montoARS: number;
  montoUSD: number;
  forma: string;
  destino: string;
  cotizacion: number;
  fecha?: string;
  fechaCompleta?: Date;
}): Promise<ResultadoActualizarSaldo & { ventaId?: string }> {
  const negocioID = String(opts.negocioID || "").trim();
  const pagoId = String(opts.pagoId || "").trim();
  const clienteNuevo = limpiarNombreClienteExacto(opts.cliente);
  if (!negocioID || !pagoId || !clienteNuevo) return { ok: false, motivo: "sin_datos" };

  const pagoRef = doc(db, `negocios/${negocioID}/pagos/${pagoId}`);
  const pagoSnap = await getDoc(pagoRef);
  if (!pagoSnap.exists()) return { ok: false, motivo: "error", detalle: "El pago ya no existe." };

  const original = pagoSnap.data() || {};
  const clienteAnterior = limpiarNombreClienteExacto(String(original.cliente ?? ""));
  const impactoNuevo = impactoPagoEditado({
    moneda: opts.moneda,
    montoARS: opts.montoARS,
    montoUSD: opts.montoUSD,
    cotizacion: opts.cotizacion,
    detallesOriginales: original.detallesPago ?? null,
  });
  if (impactoNuevo.error) {
    return { ok: false, motivo: "error", detalle: impactoNuevo.error };
  }

  const creditoViejo = creditoCuentaDePago({
    monto: original.monto,
    montoUSD: original.montoUSD,
    detallesPago: original.detallesPago ?? null,
  });
  const revertirARS = creditoViejo.ars;
  const revertirUSD = creditoViejo.usd;
  const aplicarARS = -impactoNuevo.creditoARS;
  const aplicarUSD = -impactoNuevo.creditoUSD;

  const mismoCliente = Boolean(
    clienteAnterior && nombresClienteEquivalentes(clienteAnterior, clienteNuevo)
  );
  const fichaAnterior =
    revertirARS !== 0 || revertirUSD !== 0
      ? await encontrarClienteParaSaldo(
          negocioID,
          clienteAnterior,
          String(original.clienteId ?? "").trim() || undefined
        )
      : null;
  if ((revertirARS !== 0 || revertirUSD !== 0) && !fichaAnterior) {
    return { ok: false, motivo: "no_encontrado", detalle: clienteAnterior };
  }

  const fichaNueva =
    aplicarARS !== 0 || aplicarUSD !== 0
      ? mismoCliente && fichaAnterior
        ? fichaAnterior
        : await encontrarClienteParaSaldo(negocioID, clienteNuevo)
      : null;
  if ((aplicarARS !== 0 || aplicarUSD !== 0) && !fichaNueva) {
    return { ok: false, motivo: "no_encontrado", detalle: clienteNuevo };
  }

  const datosPago: DocumentData = {
    cliente: clienteNuevo,
    moneda: opts.moneda,
    forma: opts.forma,
    destino: opts.destino,
    cotizacion: Number(opts.cotizacion) || 0,
    monto: opts.moneda === "USD" ? null : Number(opts.montoARS) || 0,
    montoUSD: opts.moneda === "USD" ? Number(opts.montoUSD) || 0 : null,
  };
  if (opts.fecha) datosPago.fecha = opts.fecha;
  if (opts.fechaCompleta) datosPago.fechaCompleta = opts.fechaCompleta;
  if (impactoNuevo.detallesPago === "borrar") {
    datosPago.detallesPago = deleteField();
  } else if (impactoNuevo.detallesPago !== "conservar") {
    datosPago.detallesPago = impactoNuevo.detallesPago;
  }

  try {
    await runTransaction(db, async (tx) => {
      const pagoTx = await tx.get(pagoRef);
      if (!pagoTx.exists()) throw new Error("El pago ya no existe.");

      const fresco = pagoTx.data() || {};
      const creditoFresco = creditoCuentaDePago({
        monto: fresco.monto,
        montoUSD: fresco.montoUSD,
        detallesPago: fresco.detallesPago ?? null,
      });
      const impactoFresco = impactoPagoEditado({
        moneda: opts.moneda,
        montoARS: opts.montoARS,
        montoUSD: opts.montoUSD,
        cotizacion: opts.cotizacion,
        detallesOriginales: fresco.detallesPago ?? null,
      });
      if (impactoFresco.error) throw new Error(impactoFresco.error);

      const clienteFresco = limpiarNombreClienteExacto(String(fresco.cliente ?? ""));
      const mismoFresco = Boolean(
        clienteFresco && nombresClienteEquivalentes(clienteFresco, clienteNuevo)
      );
      if (
        clienteFresco !== clienteAnterior ||
        creditoFresco.ars !== revertirARS ||
        creditoFresco.usd !== revertirUSD ||
        impactoFresco.creditoARS !== impactoNuevo.creditoARS ||
        impactoFresco.creditoUSD !== impactoNuevo.creditoUSD ||
        mismoFresco !== mismoCliente
      ) {
        throw new Error("El pago cambió mientras lo editabas. Abrilo de nuevo.");
      }

      const snapAnterior = fichaAnterior ? await tx.get(fichaAnterior.ref) : null;
      const snapNuevo =
        fichaNueva && (!fichaAnterior || fichaNueva.ref.path !== fichaAnterior.ref.path)
          ? await tx.get(fichaNueva.ref)
          : snapAnterior;

      if (mismoCliente && fichaNueva) {
        const deltaARS = revertirARS + aplicarARS;
        const deltaUSD = revertirUSD + aplicarUSD;
        if (deltaARS !== 0 || deltaUSD !== 0) {
          if (!snapNuevo?.exists()) throw new Error("Cliente no encontrado");
          tx.update(fichaNueva.ref, {
            saldoARS: increment(deltaARS),
            saldoUSD: increment(deltaUSD),
            ultimaActualizacion: serverTimestamp(),
          });
        }
      } else {
        if (fichaAnterior && (revertirARS !== 0 || revertirUSD !== 0)) {
          if (!snapAnterior?.exists()) throw new Error("Cliente no encontrado");
          tx.update(fichaAnterior.ref, {
            saldoARS: increment(revertirARS),
            saldoUSD: increment(revertirUSD),
            ultimaActualizacion: serverTimestamp(),
          });
        }
        if (fichaNueva && (aplicarARS !== 0 || aplicarUSD !== 0)) {
          if (!snapNuevo?.exists()) throw new Error("Cliente no encontrado");
          tx.update(fichaNueva.ref, {
            saldoARS: increment(aplicarARS),
            saldoUSD: increment(aplicarUSD),
            ultimaActualizacion: serverTimestamp(),
          });
        }
      }

      tx.update(pagoRef, datosPago);
    });
    return { ok: true, ventaId: String(original.ventaId || "").trim() || undefined };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    console.error(`Error editando pago ${pagoId}:`, error);
    if (detalle === "Cliente no encontrado") {
      return { ok: false, motivo: "no_encontrado", detalle: clienteNuevo || clienteAnterior };
    }
    return { ok: false, motivo: "error", detalle };
  }
}

function estadoTrabajoEnCuenta(estado: unknown): boolean {
  const normalizado = String(estado || "").trim().toUpperCase();
  return normalizado === "ENTREGADO" || normalizado === "PAGADO";
}

function impactoCuentaDeTrabajo(data: DocumentData | null): {
  cliente: string;
  clienteId: string;
  ars: number;
  usd: number;
} {
  if (!data) return { cliente: "", clienteId: "", ars: 0, usd: 0 };
  const cliente = limpiarNombreClienteExacto(String(data.cliente ?? ""));
  const clienteId = String(data.clienteId ?? "").trim();
  if (!estadoTrabajoEnCuenta(data.estado)) return { cliente, clienteId, ars: 0, usd: 0 };
  const precio = Number(data.precio ?? 0);
  if (!Number.isFinite(precio) || precio === 0) return { cliente, clienteId, ars: 0, usd: 0 };
  const usd = String(data.moneda || "ARS").trim().toUpperCase() === "USD";
  return { cliente, clienteId, ars: usd ? 0 : precio, usd: usd ? precio : 0 };
}

/**
 * Guarda o borra una orden y mueve la cuenta con el precio y el estado que están en Firebase.
 * Sirve para cambiar el precio las veces que haga falta: cada guardado usa el valor actual,
 * no el que tenía la pantalla.
 */
export async function guardarTrabajoConSaldo(args: {
  negocioID: string;
  trabajoId: string;
  cambios?: DocumentData;
  borrar?: boolean;
}): Promise<ResultadoActualizarSaldo> {
  const negocioID = String(args.negocioID || "").trim();
  const trabajoId = String(args.trabajoId || "").trim();
  const borrar = args.borrar === true;
  const cambios = args.cambios || {};
  if (!negocioID || !trabajoId) return { ok: false, motivo: "sin_datos" };
  if (!borrar && Object.keys(cambios).length === 0) return { ok: true };

  const trabajoRef = doc(db, `negocios/${negocioID}/trabajos/${trabajoId}`);
  let nombreAviso = limpiarNombreClienteExacto(String(cambios.cliente ?? ""));

  try {
    const previo = await getDoc(trabajoRef);
    if (!previo.exists()) {
      return borrar ? { ok: true } : { ok: false, motivo: "error", detalle: "La orden ya no existe." };
    }

    const actual = previo.data() || {};
    nombreAviso =
      nombreAviso || limpiarNombreClienteExacto(String(actual.cliente ?? ""));
    const siguiente = borrar ? null : { ...actual, ...cambios };
    const impactoPrevio = impactoCuentaDeTrabajo(actual);
    const impactoSiguiente = impactoCuentaDeTrabajo(siguiente);
    const fichas = new Map<string, ClienteRef>();

    const pedirFicha = async (impacto: { cliente: string; clienteId: string; ars: number; usd: number }) => {
      if (impacto.ars === 0 && impacto.usd === 0) return;
      if (!impacto.cliente && !impacto.clienteId) {
        throw new Error("Cliente no encontrado");
      }
      const clave = impacto.clienteId || impacto.cliente.toLowerCase();
      if (fichas.has(clave) || fichas.has(impacto.cliente.toLowerCase())) return;
      const ficha = await encontrarClienteParaSaldo(negocioID, impacto.cliente, impacto.clienteId || undefined);
      if (!ficha) throw new Error("Cliente no encontrado");
      fichas.set(clave, ficha);
      if (impacto.cliente) fichas.set(impacto.cliente.toLowerCase(), ficha);
    };

    await pedirFicha(impactoPrevio);
    await pedirFicha(impactoSiguiente);

    const fichaDe = (impacto: { cliente: string; clienteId: string }) =>
      (impacto.clienteId && fichas.get(impacto.clienteId)) ||
      (impacto.cliente && fichas.get(impacto.cliente.toLowerCase())) ||
      null;

    await runTransaction(db, async (tx) => {
      const frescoSnap = await tx.get(trabajoRef);
      if (!frescoSnap.exists()) {
        if (borrar) return;
        throw new Error("La orden ya no existe.");
      }

      const fresco = frescoSnap.data() || {};
      const frescoSiguiente = borrar ? null : { ...fresco, ...cambios };
      const viejo = impactoCuentaDeTrabajo(fresco);
      const nuevo = impactoCuentaDeTrabajo(frescoSiguiente);

      const fichaVieja = viejo.ars !== 0 || viejo.usd !== 0 ? fichaDe(viejo) : null;
      const fichaNueva = nuevo.ars !== 0 || nuevo.usd !== 0 ? fichaDe(nuevo) : null;
      if ((viejo.ars !== 0 || viejo.usd !== 0) && !fichaVieja) throw new Error("Cliente no encontrado");
      if ((nuevo.ars !== 0 || nuevo.usd !== 0) && !fichaNueva) throw new Error("Cliente no encontrado");

      const snapViejo = fichaVieja ? await tx.get(fichaVieja.ref) : null;
      const snapNuevo =
        fichaNueva && (!fichaVieja || fichaNueva.ref.path !== fichaVieja.ref.path)
          ? await tx.get(fichaNueva.ref)
          : snapViejo;
      if (fichaVieja && !snapViejo?.exists()) throw new Error("Cliente no encontrado");
      if (fichaNueva && !snapNuevo?.exists()) throw new Error("Cliente no encontrado");

      const misma = Boolean(fichaVieja && fichaNueva && fichaVieja.ref.path === fichaNueva.ref.path);
      if (misma && fichaVieja) {
        const deltaARS = nuevo.ars - viejo.ars;
        const deltaUSD = nuevo.usd - viejo.usd;
        if (deltaARS !== 0 || deltaUSD !== 0) {
          tx.update(fichaVieja.ref, {
            saldoARS: increment(deltaARS),
            saldoUSD: increment(deltaUSD),
            ultimaActualizacion: serverTimestamp(),
          });
        }
      } else {
        if (fichaVieja && (viejo.ars !== 0 || viejo.usd !== 0)) {
          tx.update(fichaVieja.ref, {
            saldoARS: increment(-viejo.ars),
            saldoUSD: increment(-viejo.usd),
            ultimaActualizacion: serverTimestamp(),
          });
        }
        if (fichaNueva && (nuevo.ars !== 0 || nuevo.usd !== 0)) {
          tx.update(fichaNueva.ref, {
            saldoARS: increment(nuevo.ars),
            saldoUSD: increment(nuevo.usd),
            ultimaActualizacion: serverTimestamp(),
          });
        }
      }

      if (borrar) tx.delete(trabajoRef);
      else tx.update(trabajoRef, cambios);
    });

    return { ok: true };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    console.error(`Error guardando orden ${trabajoId} con saldo:`, error);
    if (detalle === "Cliente no encontrado") {
      return {
        ok: false,
        motivo: "no_encontrado",
        detalle: nombreAviso,
      };
    }
    return { ok: false, motivo: "error", detalle };
  }
}
