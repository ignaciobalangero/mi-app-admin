"use client";

import { useEffect, useState } from "react";
import { collection, getDocs, orderBy, query, Timestamp, where } from "firebase/firestore";
import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { db } from "@/lib/firebase";
import {
  agruparOrdenesIngresadas,
  agruparPorCliente,
  agruparReparadosEntregados,
  anioHoy,
  contarVenta,
  inputAMes,
  mesAInput,
  mesHoy,
  reparacionDelAnio,
  reparacionDelMes,
  tortaTop,
  totalFilas,
  type AgruparOrdenes,
  type FilaCliente,
  type FilaEstado,
  type FilaOrden,
} from "@/lib/resumen/estadisticasClientes";

const COLORES = ["#0e6655", "#2980b9", "#8e44ad", "#d68910", "#c0392b", "#1abc9c", "#2c3e50", "#7f8c8d"];

const RUBROS: { clave: "reparaciones" | "repuestos" | "accesorios" | "telefonos"; titulo: string; unidad: string }[] = [
  { clave: "reparaciones", titulo: "Reparaciones", unidad: "reparaciones" },
  { clave: "repuestos", titulo: "Repuestos", unidad: "unidades" },
  { clave: "accesorios", titulo: "Accesorios", unidad: "unidades" },
  { clave: "telefonos", titulo: "Teléfonos", unidad: "unidades" },
];

const AGRUPAR_ORDENES: { clave: AgruparOrdenes; titulo: string }[] = [
  { clave: "dia", titulo: "Por día" },
  { clave: "semana", titulo: "Por semana" },
  { clave: "mes", titulo: "Por mes" },
  { clave: "diaSemana", titulo: "Día de semana" },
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
  const [trabajos, setTrabajos] = useState<Record<string, unknown>[]>([]);
  const [agruparOrdenes, setAgruparOrdenes] = useState<AgruparOrdenes>("dia");
  const [agruparEstados, setAgruparEstados] = useState<AgruparOrdenes>("dia");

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
        const qTrabajos = query(collection(db, `negocios/${negocioID}/trabajos`));
        const [ventasRes, trabajosRes] = await Promise.allSettled([getDocs(qVentas), getDocs(qTrabajos)]);
        if (cancelado) return;

        const repuestos: { cliente: string; cantidad: number }[] = [];
        const accesorios: { cliente: string; cantidad: number }[] = [];
        const telefonos: { cliente: string; cantidad: number }[] = [];
        const reparaciones: { cliente: string; cantidad: number }[] = [];
        const trabajosCargados: Record<string, unknown>[] = [];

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
            trabajosCargados.push(data);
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
        setTrabajos(trabajosCargados);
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
                onClick={() => {
                  setPeriodo("mes");
                  setAgruparOrdenes("dia");
                  setAgruparEstados("dia");
                }}
                className={`rounded-xl px-4 py-2 text-sm font-bold ${
                  periodo === "mes" ? "bg-[#2c3e50] text-white" : "bg-gray-100 text-gray-700"
                }`}
              >
                Mes
              </button>
              <button
                type="button"
                onClick={() => {
                  setPeriodo("anio");
                  setAgruparOrdenes("mes");
                  setAgruparEstados("mes");
                }}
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
              ? "En el año, reparaciones muestra los 20 clientes que más teléfonos trajeron a reparar. Abajo ves cuántas órdenes ingresaron."
              : "Cada torta muestra quién más movió ese rubro. Si hay muchos clientes, los de más abajo se juntan en Otros. Abajo ves cuántas órdenes ingresaron."}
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
        <>
        <TarjetaOrdenes
          trabajos={trabajos}
          periodo={periodo}
          mes={mes}
          anio={anio}
          agrupar={agruparOrdenes}
          onAgrupar={setAgruparOrdenes}
        />
        <TarjetaEstados
          trabajos={trabajos}
          periodo={periodo}
          mes={mes}
          anio={anio}
          agrupar={agruparEstados}
          onAgrupar={setAgruparEstados}
        />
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
        </>
      )}
    </div>
  );
}

function TarjetaOrdenes({
  trabajos,
  periodo,
  mes,
  anio,
  agrupar,
  onAgrupar,
}: {
  trabajos: Record<string, unknown>[];
  periodo: "mes" | "anio";
  mes: string;
  anio: string;
  agrupar: AgruparOrdenes;
  onAgrupar: (valor: AgruparOrdenes) => void;
}) {
  const vista = agruparOrdenesIngresadas(trabajos, { periodo, mes, anio, agrupar });
  const porDia = agruparOrdenesIngresadas(trabajos, { periodo, mes, anio, agrupar: "dia" });
  const porSemana = agruparOrdenesIngresadas(trabajos, { periodo, mes, anio, agrupar: "semana" });
  const porDiaSemana = agruparOrdenesIngresadas(trabajos, { periodo, mes, anio, agrupar: "diaSemana" });
  const porMes = agruparOrdenesIngresadas(trabajos, { periodo, mes, anio, agrupar: "mes" });
  const nota =
    agrupar === "mes"
      ? `Meses de ${periodo === "anio" ? anio : mes.split("-")[1]}, para comparar.`
      : agrupar === "dia" && periodo === "anio"
        ? "Los 20 días del año con más órdenes."
        : agrupar === "semana"
          ? "Semanas de lunes a domingo."
          : agrupar === "diaSemana"
            ? "Suma de cada día de la semana en el período."
            : "Cada equipo que entró, según la fecha de ingreso.";

  return (
    <section className="bg-white rounded-2xl p-5 shadow-lg border border-gray-200">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-lg font-bold text-gray-900">Órdenes ingresadas</h3>
          <p className="text-sm text-gray-600">
            {vista.total.toLocaleString("es-AR")} en {etiquetaPeriodo(periodo, mes, anio)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {AGRUPAR_ORDENES.map((opcion) => (
            <button
              key={opcion.clave}
              type="button"
              onClick={() => onAgrupar(opcion.clave)}
              className={`rounded-xl px-3 py-2 text-sm font-bold ${
                agrupar === opcion.clave ? "bg-[#2c3e50] text-white" : "bg-gray-100 text-gray-700"
              }`}
            >
              {opcion.titulo}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <ResumenPico titulo="Día con más órdenes" pico={porDia.pico} />
        <ResumenPico titulo="Semana con más órdenes" pico={porSemana.pico} />
        <ResumenPico titulo="Mes con más órdenes" pico={porMes.pico} />
        <ResumenPico titulo="Día de semana más cargado" pico={porDiaSemana.pico} />
      </div>

      <p className="mt-4 text-xs text-gray-500">{nota}</p>

      {vista.total === 0 && agrupar !== "mes" ? (
        <p className="py-10 text-center text-sm text-gray-500">No ingresaron órdenes en este período.</p>
      ) : (
        <>
          <div className="mt-3 h-72 overflow-x-auto">
            <div
              className="h-full"
              style={{ minWidth: vista.filas.length > 16 ? Math.max(900, vista.filas.length * 28) : undefined }}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={vista.filas}>
                  <XAxis
                    dataKey="etiqueta"
                    tick={{ fill: "#374151", fontSize: 11 }}
                    interval={vista.filas.length > 20 ? 1 : 0}
                    angle={agrupar === "semana" || vista.filas.length > 16 ? -35 : 0}
                    textAnchor={agrupar === "semana" || vista.filas.length > 16 ? "end" : "middle"}
                    height={agrupar === "semana" || vista.filas.length > 16 ? 70 : 30}
                  />
                  <YAxis allowDecimals={false} tick={{ fill: "#374151" }} />
                  <Tooltip
                    formatter={(value) => [`${Number(value || 0).toLocaleString("es-AR")} órdenes`, "Ingresadas"]}
                    labelStyle={{ color: "#374151", fontWeight: "bold" }}
                  />
                  <Bar dataKey="cantidad" fill="#0e6655" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <ol className="mt-3 max-h-52 space-y-1 overflow-y-auto">
            {vista.filas
              .filter((fila) => fila.cantidad > 0 || agrupar === "diaSemana" || (agrupar === "dia" && periodo === "mes"))
              .map((fila) => (
                <li key={fila.clave} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-gray-800">{fila.etiqueta}</span>
                  <span className="font-semibold text-gray-900">{fila.cantidad.toLocaleString("es-AR")}</span>
                </li>
              ))}
          </ol>
        </>
      )}
    </section>
  );
}

function TarjetaEstados({
  trabajos,
  periodo,
  mes,
  anio,
  agrupar,
  onAgrupar,
}: {
  trabajos: Record<string, unknown>[];
  periodo: "mes" | "anio";
  mes: string;
  anio: string;
  agrupar: AgruparOrdenes;
  onAgrupar: (valor: AgruparOrdenes) => void;
}) {
  const vista = agruparReparadosEntregados(trabajos, { periodo, mes, anio, agrupar });
  const notaBase =
    "Reparado: quedó reparado, entregado o pagado, sin los sin reparación. Entregado: quedó entregado o pagado. La fecha es la del último cambio de estado.";
  const nota =
    agrupar === "mes"
      ? `${notaBase} Meses de ${periodo === "anio" ? anio : mes.split("-")[1]}, para comparar.`
      : agrupar === "dia" && periodo === "anio"
        ? `${notaBase} Los 20 días del año con más movimiento.`
        : notaBase;

  return (
    <section className="bg-white rounded-2xl p-5 shadow-lg border border-gray-200">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-lg font-bold text-gray-900">Reparados y entregados</h3>
          <p className="text-sm text-gray-600">
            {vista.totalReparados.toLocaleString("es-AR")} reparados · {vista.totalEntregados.toLocaleString("es-AR")} entregados en{" "}
            {etiquetaPeriodo(periodo, mes, anio)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {AGRUPAR_ORDENES.map((opcion) => (
            <button
              key={opcion.clave}
              type="button"
              onClick={() => onAgrupar(opcion.clave)}
              className={`rounded-xl px-3 py-2 text-sm font-bold ${
                agrupar === opcion.clave ? "bg-[#2c3e50] text-white" : "bg-gray-100 text-gray-700"
              }`}
            >
              {opcion.titulo}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-4 text-xs text-gray-500">{nota}</p>

      {vista.totalReparados === 0 && vista.totalEntregados === 0 && agrupar !== "mes" ? (
        <p className="py-10 text-center text-sm text-gray-500">No hay reparados ni entregados en este período.</p>
      ) : (
        <>
          <div className="mt-3 h-72 overflow-x-auto">
            <div
              className="h-full"
              style={{ minWidth: vista.filas.length > 16 ? Math.max(900, vista.filas.length * 28) : undefined }}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={vista.filas}>
                  <XAxis
                    dataKey="etiqueta"
                    tick={{ fill: "#374151", fontSize: 11 }}
                    interval={vista.filas.length > 20 ? 1 : 0}
                    angle={agrupar === "semana" || vista.filas.length > 16 ? -35 : 0}
                    textAnchor={agrupar === "semana" || vista.filas.length > 16 ? "end" : "middle"}
                    height={agrupar === "semana" || vista.filas.length > 16 ? 70 : 30}
                  />
                  <YAxis allowDecimals={false} tick={{ fill: "#374151" }} />
                  <Tooltip
                    formatter={(value, name) => [
                      `${Number(value || 0).toLocaleString("es-AR")} celulares`,
                      name === "reparados" ? "Reparados" : "Entregados",
                    ]}
                    labelStyle={{ color: "#374151", fontWeight: "bold" }}
                  />
                  <Legend formatter={(value) => (value === "reparados" ? "Reparados" : "Entregados")} />
                  <Bar dataKey="reparados" fill="#d68910" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="entregados" fill="#0e6655" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <ol className="mt-3 max-h-52 space-y-1 overflow-y-auto">
            {vista.filas
              .filter(
                (fila: FilaEstado) =>
                  fila.reparados > 0 ||
                  fila.entregados > 0 ||
                  agrupar === "diaSemana" ||
                  (agrupar === "dia" && periodo === "mes")
              )
              .map((fila) => (
                <li key={fila.clave} className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-gray-800">{fila.etiqueta}</span>
                  <span className="font-semibold text-[#d68910]">{fila.reparados.toLocaleString("es-AR")} rep.</span>
                  <span className="font-semibold text-[#0e6655]">{fila.entregados.toLocaleString("es-AR")} ent.</span>
                </li>
              ))}
          </ol>
        </>
      )}
    </section>
  );
}

function etiquetaPeriodo(periodo: "mes" | "anio" | string, mes: string, anio: string): string {
  if (periodo === "anio") return anio;
  const [mm, yyyy] = mes.split("-");
  const nombres = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
  ];
  const nombre = nombres[Number(mm) - 1];
  return nombre && yyyy ? `${nombre} ${yyyy}` : mes;
}

function ResumenPico({ titulo, pico }: { titulo: string; pico: FilaOrden | null }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{titulo}</p>
      <p className="mt-1 text-base font-bold text-gray-900">{pico ? pico.etiqueta : "—"}</p>
      <p className="text-sm text-gray-600">{pico ? `${pico.cantidad.toLocaleString("es-AR")} órdenes` : "Sin datos"}</p>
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
