"use client";

import { useEffect, useState } from "react";
import { collection, getDocs, orderBy, query, Timestamp, where } from "firebase/firestore";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { db } from "@/lib/firebase";
import {
  agruparPorCliente,
  anioHoy,
  contarVenta,
  inputAMes,
  mesAInput,
  mesHoy,
  reparacionDelAnio,
  reparacionDelMes,
  tortaTop,
  totalFilas,
  type FilaCliente,
} from "@/lib/resumen/estadisticasClientes";

const COLORES = ["#0e6655", "#2980b9", "#8e44ad", "#d68910", "#c0392b", "#1abc9c", "#2c3e50", "#7f8c8d"];

const RUBROS: { clave: "reparaciones" | "repuestos" | "accesorios" | "telefonos"; titulo: string; unidad: string }[] = [
  { clave: "reparaciones", titulo: "Reparaciones", unidad: "reparaciones" },
  { clave: "repuestos", titulo: "Repuestos", unidad: "unidades" },
  { clave: "accesorios", titulo: "Accesorios", unidad: "unidades" },
  { clave: "telefonos", titulo: "Teléfonos", unidad: "unidades" },
];

interface Props {
  negocioID: string;
  mesInicial?: string;
}

export default function EstadisticasClientes({ negocioID, mesInicial }: Props) {
  const [periodo, setPeriodo] = useState<"mes" | "anio">("mes");
  const [mes, setMes] = useState(mesInicial || mesHoy());
  const [anio, setAnio] = useState(anioHoy());
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [datos, setDatos] = useState<Record<(typeof RUBROS)[number]["clave"], FilaCliente[]>>({
    reparaciones: [],
    repuestos: [],
    accesorios: [],
    telefonos: [],
  });

  useEffect(() => {
    if (!negocioID) return;
    if (periodo === "mes" && !mes) return;
    if (periodo === "anio" && !/^\d{4}$/.test(anio)) return;
    let cancelado = false;
    const cargar = async () => {
      setCargando(true);
      setError(null);
      const partes = mes.split("-");
      const mesNum = parseInt(partes[0], 10);
      const anioMes = parseInt(partes[1], 10);
      const anioNum = periodo === "anio" ? parseInt(anio, 10) : anioMes;
      if (!anioNum || (periodo === "mes" && !mesNum)) return;

      try {
        const start = Timestamp.fromDate(
          periodo === "anio"
            ? new Date(anioNum, 0, 1, 0, 0, 0, 0)
            : new Date(anioNum, mesNum - 1, 1, 0, 0, 0, 0)
        );
        const end = Timestamp.fromDate(
          periodo === "anio"
            ? new Date(anioNum, 11, 31, 23, 59, 59, 999)
            : new Date(anioNum, mesNum, 0, 23, 59, 59, 999)
        );
        const qVentas = query(
          collection(db, `negocios/${negocioID}/ventasGeneral`),
          where("timestamp", ">=", start),
          where("timestamp", "<=", end),
          orderBy("timestamp")
        );
        const qTrabajos = query(
          collection(db, `negocios/${negocioID}/trabajos`),
          where("estado", "in", ["REPARADO", "ENTREGADO", "PAGADO"])
        );
        const [ventasRes, trabajosRes] = await Promise.allSettled([getDocs(qVentas), getDocs(qTrabajos)]);
        if (cancelado) return;

        const repuestos: { cliente: string; cantidad: number }[] = [];
        const accesorios: { cliente: string; cantidad: number }[] = [];
        const telefonos: { cliente: string; cantidad: number }[] = [];
        const reparaciones: { cliente: string; cantidad: number }[] = [];

        if (ventasRes.status === "fulfilled") {
          ventasRes.value.forEach((docSnap) => {
            const cuenta = contarVenta(docSnap.data() as Record<string, unknown>);
            repuestos.push(...cuenta.repuestos);
            accesorios.push(...cuenta.accesorios);
            telefonos.push(...cuenta.telefonos);
          });
        }
        if (trabajosRes.status === "fulfilled") {
          trabajosRes.value.forEach((docSnap) => {
            const data = docSnap.data() as Record<string, unknown>;
            const fila =
              periodo === "anio" ? reparacionDelAnio(data, anio) : reparacionDelMes(data, mes);
            if (fila) reparaciones.push(fila);
          });
        }
        if (ventasRes.status === "rejected" && trabajosRes.status === "rejected") {
          throw ventasRes.reason;
        }

        setDatos({
          reparaciones: agruparPorCliente(reparaciones),
          repuestos: agruparPorCliente(repuestos),
          accesorios: agruparPorCliente(accesorios),
          telefonos: agruparPorCliente(telefonos),
        });
        if (ventasRes.status === "rejected" || trabajosRes.status === "rejected") {
          setError(
            periodo === "anio"
              ? "Una parte no se pudo leer. El resto es del año elegido."
              : "Una parte no se pudo leer. El resto es del mes elegido."
          );
        }
      } catch (e) {
        console.error(e);
        if (!cancelado) setError("No se pudieron cargar las estadísticas.");
      } finally {
        if (!cancelado) setCargando(false);
      }
    };
    void cargar();
    return () => {
      cancelado = true;
    };
  }, [negocioID, mes, anio, periodo]);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl p-6 shadow-xl border-2 border-gray-300">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="flex flex-col gap-3">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPeriodo("mes")}
                className={`rounded-xl px-4 py-2 text-sm font-bold ${
                  periodo === "mes" ? "bg-[#2c3e50] text-white" : "bg-gray-100 text-gray-700"
                }`}
              >
                Mes
              </button>
              <button
                type="button"
                onClick={() => setPeriodo("anio")}
                className={`rounded-xl px-4 py-2 text-sm font-bold ${
                  periodo === "anio" ? "bg-[#2c3e50] text-white" : "bg-gray-100 text-gray-700"
                }`}
              >
                Año
              </button>
            </div>
            {periodo === "mes" ? (
              <div>
                <label htmlFor="mes-estadisticas" className="block text-base font-bold text-gray-900 mb-3">
                  Mes
                </label>
                <input
                  id="mes-estadisticas"
                  type="month"
                  value={mesAInput(mes)}
                  onChange={(e) => {
                    const siguiente = inputAMes(e.target.value);
                    if (siguiente) setMes(siguiente);
                  }}
                  className="px-4 py-3 border-2 border-blue-400 rounded-xl bg-white text-gray-900 font-semibold shadow-md"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="anio-estadisticas" className="block text-base font-bold text-gray-900 mb-3">
                  Año
                </label>
                <input
                  id="anio-estadisticas"
                  type="number"
                  min={2020}
                  max={2100}
                  value={anio}
                  onChange={(e) => setAnio(e.target.value)}
                  className="w-32 px-4 py-3 border-2 border-blue-400 rounded-xl bg-white text-gray-900 font-semibold shadow-md"
                />
              </div>
            )}
          </div>
          <p className="text-sm text-gray-600 max-w-md">
            {periodo === "anio"
              ? "En el año, reparaciones muestra los 20 clientes que más teléfonos trajeron a reparar."
              : "Cada torta muestra quién más movió ese rubro. Si hay muchos clientes, los de más abajo se juntan en Otros."}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{error}</div>
      )}

      {cargando ? (
        <div className="bg-white rounded-2xl p-8 shadow-lg text-center text-gray-600">
          {periodo === "anio" ? "Cargando el año…" : "Cargando el mes…"}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {RUBROS.map((rubro) => (
            <TarjetaRubro
              key={rubro.clave}
              titulo={
                periodo === "anio" && rubro.clave === "reparaciones"
                  ? `Reparaciones ${anio}`
                  : rubro.titulo
              }
              unidad={rubro.unidad}
              filas={
                periodo === "anio" && rubro.clave === "reparaciones"
                  ? datos.reparaciones.slice(0, 20)
                  : datos[rubro.clave]
              }
              totalBase={
                periodo === "anio" && rubro.clave === "reparaciones"
                  ? totalFilas(datos.reparaciones)
                  : undefined
              }
              nota={
                periodo === "anio" && rubro.clave === "reparaciones"
                  ? "Los 20 clientes que más teléfonos trajeron a reparar."
                  : undefined
              }
              puestos={periodo === "anio" && rubro.clave === "reparaciones"}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TarjetaRubro({
  titulo,
  unidad,
  filas,
  totalBase,
  nota,
  puestos,
}: {
  titulo: string;
  unidad: string;
  filas: FilaCliente[];
  totalBase?: number;
  nota?: string;
  puestos?: boolean;
}) {
  const total = totalBase ?? totalFilas(filas);
  const torta = tortaTop(filas);

  return (
    <section className="bg-white rounded-2xl p-5 shadow-lg border border-gray-200">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h3 className="text-lg font-bold text-gray-900">{titulo}</h3>
        <p className="text-sm font-semibold text-gray-600">
          {total.toLocaleString("es-AR")} {unidad}
        </p>
      </div>
      {nota && <p className="text-xs text-gray-500 mb-2">{nota}</p>}

      {total === 0 ? (
        <p className="py-10 text-center text-sm text-gray-500">Nada en este período.</p>
      ) : (
        <>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={torta}
                  dataKey="cantidad"
                  nameKey="cliente"
                  innerRadius={52}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {torta.map((fila, i) => (
                    <Cell key={fila.cliente} fill={COLORES[i % COLORES.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value, _name, item) => {
                    const cantidad = Number(value) || 0;
                    const cliente = String(item?.payload?.cliente || "");
                    const porcentaje = total > 0 ? Math.round((cantidad / total) * 100) : 0;
                    return [`${cantidad.toLocaleString("es-AR")} (${porcentaje}%)`, cliente];
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ol className={`mt-2 space-y-1 overflow-y-auto ${puestos ? "max-h-80" : "max-h-52"}`}>
            {filas.map((fila, i) => {
              const porcentaje = total > 0 ? Math.round((fila.cantidad / total) * 100) : 0;
              return (
                <li key={fila.cliente} className="flex items-center gap-2 text-sm">
                  {puestos && (
                    <span className="w-6 shrink-0 text-right font-semibold text-gray-500">{i + 1}</span>
                  )}
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ background: i < 7 ? COLORES[i % COLORES.length] : COLORES[7] }}
                  />
                  <span className="min-w-0 flex-1 truncate text-gray-800">{fila.cliente}</span>
                  <span className="font-semibold text-gray-900">{fila.cantidad.toLocaleString("es-AR")}</span>
                  <span className="w-10 text-right text-gray-500">{porcentaje}%</span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
