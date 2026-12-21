"use client";

import { useEffect, useMemo, useState } from "react";

const CLAVE = "formador-simulacion-tarjeta";

type PlanCuotas = {
  cuotas: number;
  porcentaje: string;
};

type ConfigGuardada = {
  cobro: string;
  planes: PlanCuotas[];
};

/** Porcentajes de la simulación de Mercado Pago, ya con IVA. */
const PLANES_INICIALES: PlanCuotas[] = [
  { cuotas: 1, porcentaje: "0" },
  { cuotas: 2, porcentaje: "9,43" },
  { cuotas: 3, porcentaje: "12,69" },
  { cuotas: 6, porcentaje: "22,61" },
  { cuotas: 9, porcentaje: "32,05" },
  { cuotas: 12, porcentaje: "39,07" },
  { cuotas: 18, porcentaje: "50,32" },
];

const COBRO_INICIAL = "7,99";

function parsePct(valor: string): number {
  const t = valor.trim();
  if (!t) return 0;
  const n = t.includes(",")
    ? parseFloat(t.replace(/\./g, "").replace(",", "."))
    : parseFloat(t);
  return Number.isFinite(n) ? n : 0;
}

function parsePesos(valor: string): number {
  const t = valor.trim().replace(/\$/g, "").replace(/\s/g, "");
  if (!t) return 0;
  const n = t.includes(",")
    ? parseFloat(t.replace(/\./g, "").replace(",", "."))
    : parseFloat(t.replace(/\./g, ""));
  return Number.isFinite(n) ? n : 0;
}

function pesos(n: number): string {
  return `$${Math.round(n).toLocaleString("es-AR")}`;
}

function pctTexto(n: number): string {
  return n.toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function precioParaRecibir(neto: number, pctTotal: number): number {
  const factor = 1 - pctTotal / 100;
  if (neto <= 0 || factor <= 0) return 0;
  return Math.ceil(neto / factor);
}

export default function SimulacionTarjeta() {
  const [tipo, setTipo] = useState<"telefono" | "accesorio">("telefono");
  const [producto, setProducto] = useState("");
  const [precioStr, setPrecioStr] = useState("");
  const [cobroStr, setCobroStr] = useState(COBRO_INICIAL);
  const [planes, setPlanes] = useState<PlanCuotas[]>(PLANES_INICIALES);
  const [planElegido, setPlanElegido] = useState(12);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CLAVE);
      if (raw) {
        const data = JSON.parse(raw) as ConfigGuardada;
        if (typeof data.cobro === "string") setCobroStr(data.cobro);
        if (Array.isArray(data.planes) && data.planes.length > 0) {
          setPlanes(
            data.planes.map((p) => ({
              cuotas: Number(p.cuotas) || 1,
              porcentaje: String(p.porcentaje ?? "0"),
            }))
          );
        }
      }
    } catch {
      /* se usan los porcentajes iniciales */
    }
    setListo(true);
  }, []);

  useEffect(() => {
    if (!listo) return;
    const data: ConfigGuardada = { cobro: cobroStr, planes };
    localStorage.setItem(CLAVE, JSON.stringify(data));
  }, [cobroStr, planes, listo]);

  const neto = parsePesos(precioStr);
  const pctCobro = parsePct(cobroStr);

  const filas = useMemo(() => {
    return planes.map((plan) => {
      const pctCuotas = parsePct(plan.porcentaje);
      const pctTotal = pctCobro + pctCuotas;
      const precioTarjeta = precioParaRecibir(neto, pctTotal);
      const costoCobro = Math.round(precioTarjeta * (pctCobro / 100));
      const costoCuotas = Math.round(precioTarjeta * (pctCuotas / 100));
      const recibis = precioTarjeta - costoCobro - costoCuotas;
      const valorCuota = plan.cuotas > 0 ? Math.ceil(precioTarjeta / plan.cuotas) : 0;
      return {
        cuotas: plan.cuotas,
        pctCuotas,
        pctTotal,
        precioTarjeta,
        costoCobro,
        costoCuotas,
        recibis,
        valorCuota,
        valido: neto > 0 && pctTotal < 100 && precioTarjeta > 0,
      };
    });
  }, [planes, pctCobro, neto]);

  const elegida = filas.find((f) => f.cuotas === planElegido) || filas[0];

  const presupuesto = useMemo(() => {
    if (!elegida?.valido) return "";
    const nombre = producto.trim() || (tipo === "telefono" ? "Teléfono" : "Accesorio");
    const lineas = [
      `——— *Presupuesto* ———`,
      ``,
      `*${nombre}*`,
      `Precio de contado: *${pesos(neto)}*`,
      ``,
      `Con tarjeta:`,
      ...filas
        .filter((f) => f.valido)
        .map((f) =>
          f.cuotas === 1
            ? `• 1 pago: *${pesos(f.precioTarjeta)}*`
            : `• ${f.cuotas} cuotas de *${pesos(f.valorCuota)}* (total ${pesos(f.precioTarjeta)})`
        ),
    ];
    return lineas.join("\n");
  }, [elegida, filas, neto, producto, tipo]);

  const cambiarPlan = (cuotas: number, porcentaje: string) => {
    setPlanes((prev) => prev.map((p) => (p.cuotas === cuotas ? { ...p, porcentaje } : p)));
  };

  const copiar = async () => {
    if (!presupuesto) return;
    try {
      await navigator.clipboard.writeText(presupuesto);
      alert("Presupuesto copiado. Pegalo en WhatsApp.");
    } catch {
      alert("No se pudo copiar. Seleccioná el texto y copialo a mano.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-lg border border-[#ecf0f1]">
        <div className="flex items-center gap-4 mb-6">
          <div className="w-12 h-12 bg-[#8e44ad] rounded-xl flex items-center justify-center">
            <span className="text-white text-2xl">💳</span>
          </div>
          <div>
            <h2 className="text-2xl font-bold text-[#2c3e50]">Simulación de tarjeta</h2>
            <p className="text-[#7f8c8d] mt-1">
              Poné el precio de contado. El precio con tarjeta se arma para que, después del cobro y las cuotas, te quede ese monto.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <button
            type="button"
            onClick={() => setTipo("telefono")}
            className={`px-4 py-2 rounded-lg font-semibold ${
              tipo === "telefono" ? "bg-[#8e44ad] text-white" : "bg-gray-200 text-gray-700"
            }`}
          >
            Teléfono
          </button>
          <button
            type="button"
            onClick={() => setTipo("accesorio")}
            className={`px-4 py-2 rounded-lg font-semibold ${
              tipo === "accesorio" ? "bg-[#8e44ad] text-white" : "bg-gray-200 text-gray-700"
            }`}
          >
            Accesorio
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <label className="block">
            <span className="block text-sm font-semibold text-[#2c3e50] mb-2">
              {tipo === "telefono" ? "Teléfono" : "Accesorio"}
            </span>
            <input
              type="text"
              value={producto}
              onChange={(e) => setProducto(e.target.value)}
              placeholder={tipo === "telefono" ? "Ej: iPhone 16 128 GB" : "Ej: Funda iPhone 16"}
              className="w-full px-4 py-3 border-2 border-[#bdc3c7] rounded-lg bg-white text-[#2c3e50] font-medium"
            />
          </label>
          <label className="block">
            <span className="block text-sm font-semibold text-[#2c3e50] mb-2">Precio de contado</span>
            <input
              inputMode="decimal"
              type="text"
              value={precioStr}
              onChange={(e) => setPrecioStr(e.target.value)}
              placeholder="Ej: 1200000"
              className="w-full px-4 py-3 border-2 border-[#bdc3c7] rounded-lg bg-white text-[#2c3e50] font-medium"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div>
            <label className="block mb-4">
              <span className="block text-sm font-semibold text-[#2c3e50] mb-2">
                % cobro al instante, con IVA
              </span>
              <input
                inputMode="decimal"
                type="text"
                value={cobroStr}
                onChange={(e) => setCobroStr(e.target.value)}
                className="w-full max-w-[180px] px-4 py-3 border-2 border-[#bdc3c7] rounded-lg bg-white text-[#2c3e50] font-medium"
              />
              <span className="block text-xs text-[#7f8c8d] mt-1">
                Es el costo por cobro de Mercado Pago. En la simulación de ejemplo era 7,99%.
              </span>
            </label>

            <p className="text-sm font-semibold text-[#2c3e50] mb-2">% de cuotas, con IVA</p>
            <p className="text-xs text-[#7f8c8d] mb-3">
              Cambialos cuando Mercado Pago actualice las tasas. En 1 pago el recargo de cuotas es 0.
            </p>
            <div className="space-y-2">
              {planes.map((plan) => (
                <label
                  key={plan.cuotas}
                  className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${
                    planElegido === plan.cuotas ? "border-[#8e44ad] bg-purple-50" : "border-[#ecf0f1]"
                  }`}
                >
                  <input
                    type="radio"
                    name="plan-cuotas"
                    checked={planElegido === plan.cuotas}
                    onChange={() => setPlanElegido(plan.cuotas)}
                  />
                  <span className="w-24 text-sm font-semibold text-[#2c3e50]">
                    {plan.cuotas === 1 ? "1 pago" : `${plan.cuotas} cuotas`}
                  </span>
                  <input
                    inputMode="decimal"
                    type="text"
                    value={plan.porcentaje}
                    onChange={(e) => cambiarPlan(plan.cuotas, e.target.value)}
                    className="w-24 px-3 py-2 border-2 border-[#bdc3c7] rounded-lg bg-white text-[#2c3e50] text-sm"
                  />
                  <span className="text-sm text-[#7f8c8d]">%</span>
                </label>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#ecf0f1] bg-[#f8f9fa] p-5">
            <p className="text-sm text-[#7f8c8d]">Plan elegido</p>
            <p className="text-lg font-bold text-[#2c3e50] mb-3">
              {elegida?.cuotas === 1 ? "1 pago" : `${elegida?.cuotas || ""} cuotas`}
            </p>
            {!elegida?.valido ? (
              <p className="text-sm text-[#7f8c8d]">Cargá el precio de contado para ver la simulación.</p>
            ) : (
              <div className="space-y-2 text-sm text-[#2c3e50]">
                <div className="flex justify-between gap-3">
                  <span>El cliente paga</span>
                  <strong>{pesos(elegida.precioTarjeta)}</strong>
                </div>
                {elegida.cuotas > 1 && (
                  <div className="flex justify-between gap-3">
                    <span>Cada cuota</span>
                    <strong>{pesos(elegida.valorCuota)}</strong>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span>Costo por cobro ({pctTexto(pctCobro)}%)</span>
                  <span>- {pesos(elegida.costoCobro)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span>Costo por cuotas ({pctTexto(elegida.pctCuotas)}%)</span>
                  <span>- {pesos(elegida.costoCuotas)}</span>
                </div>
                <div className="flex justify-between gap-3 border-t border-[#d5dbdb] pt-2 text-base">
                  <span>Te queda</span>
                  <strong className="text-[#27ae60]">{pesos(elegida.recibis)}</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-lg border border-[#ecf0f1]">
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
          <div>
            <h3 className="text-xl font-bold text-[#2c3e50]">Presupuesto</h3>
            <p className="text-[#7f8c8d] text-sm">Listo para copiar y mandar.</p>
          </div>
          <button
            type="button"
            onClick={() => void copiar()}
            disabled={!presupuesto}
            className={`px-5 py-3 rounded-lg font-semibold ${
              presupuesto
                ? "bg-gradient-to-r from-[#8e44ad] to-[#6c3483] text-white"
                : "bg-gray-300 text-gray-500 cursor-not-allowed"
            }`}
          >
            Copiar presupuesto
          </button>
        </div>

        {filas.some((f) => f.valido) && (
          <div className="overflow-x-auto mb-4">
            <table className="w-full border-collapse min-w-[640px]">
              <thead>
                <tr className="bg-[#ecf0f1]">
                  <th className="p-3 text-left text-sm font-semibold text-[#2c3e50] border border-[#bdc3c7]">Plan</th>
                  <th className="p-3 text-right text-sm font-semibold text-[#2c3e50] border border-[#bdc3c7]">Cliente paga</th>
                  <th className="p-3 text-right text-sm font-semibold text-[#2c3e50] border border-[#bdc3c7]">Cuota</th>
                  <th className="p-3 text-right text-sm font-semibold text-[#2c3e50] border border-[#bdc3c7]">Te queda</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr
                    key={f.cuotas}
                    className={f.cuotas === planElegido ? "bg-purple-50" : "bg-white"}
                  >
                    <td className="p-3 border border-[#bdc3c7] text-sm">
                      {f.cuotas === 1 ? "1 pago" : `${f.cuotas} cuotas`}
                    </td>
                    <td className="p-3 border border-[#bdc3c7] text-sm text-right font-bold">
                      {f.valido ? pesos(f.precioTarjeta) : "—"}
                    </td>
                    <td className="p-3 border border-[#bdc3c7] text-sm text-right">
                      {f.valido ? pesos(f.valorCuota) : "—"}
                    </td>
                    <td className="p-3 border border-[#bdc3c7] text-sm text-right text-[#27ae60] font-semibold">
                      {f.valido ? pesos(f.recibis) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <textarea
          value={presupuesto}
          readOnly
          className="w-full h-56 px-4 py-3 border-2 border-[#bdc3c7] rounded-lg bg-[#f8f9fa] text-[#2c3e50] font-mono text-sm resize-none"
          placeholder="Cargá el producto y el precio de contado para armar el presupuesto."
        />
      </div>
    </div>
  );
}
