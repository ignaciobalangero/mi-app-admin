"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { collection, getDocs, writeBatch, doc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import EscanerCodigoBarras from "@/components/EscanerCodigoBarras";
import PanelEscanerCodigo from "@/components/PanelEscanerCodigo";
import {
  normalizarCodigoEscaneado,
  parsearUrlProductoStock,
} from "@/lib/buscarProductoPorCodigoBarras";
import { esEquipoConCamara } from "@/lib/esEquipoConCamara";
import {
  fusionarCategoriasUnicas,
  fusionarValoresUnicos,
} from "@/lib/categoriaRepuesto";
import {
  calcularDiferenciasConteo,
  calcularDiferenciasPrecio,
  crearLineasConteo,
  docAProductoControlStock,
  filtrarProductosControl,
  sumaCantidades,
  generarHtmlImpresionControlStock,
  imprimirControlStock,
  parseStockReal,
  preciosUnitariosDesdeProducto,
  subtituloFiltrosControl,
  type DiferenciaConteoStock,
  type DiferenciaPrecioStock,
  type FiltroTiendaControl,
  type LineaConteoStock,
  type ProductoControlStock,
} from "@/lib/controlStockRepuestos";
import type { FamiliaModelo } from "@/lib/repuestos/resumenCostosImagen";

type PasoControl = "config" | "conteo" | "resumen";

interface Props {
  negocioID: string;
  abierto: boolean;
  onCerrar: () => void;
  onStockActualizado?: () => void;
}

export default function ControlStockRepuestos({
  negocioID,
  abierto,
  onCerrar,
  onStockActualizado,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [paso, setPaso] = useState<PasoControl>("config");
  const [cargando, setCargando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [todosProductos, setTodosProductos] = useState<ProductoControlStock[]>([]);
  const [categorias, setCategorias] = useState<string[]>([]);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [proveedores, setProveedores] = useState<string[]>([]);
  const [categoriasElegidas, setCategoriasElegidas] = useState<string[]>([]);
  const [familiasElegidas, setFamiliasElegidas] = useState<FamiliaModelo[]>(["Android", "iPhone"]);
  const [marcaFiltro, setMarcaFiltro] = useState("");
  const [confirmandoBorrado, setConfirmandoBorrado] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [proveedorFiltro, setProveedorFiltro] = useState("");
  const [filtroTienda, setFiltroTienda] = useState<FiltroTiendaControl>("todos");

  const [lineas, setLineas] = useState<LineaConteoStock[]>([]);
  const [busquedaConteo, setBusquedaConteo] = useState("");
  const [diferencias, setDiferencias] = useState<DiferenciaConteoStock[]>([]);
  const [diferenciasPrecio, setDiferenciasPrecio] = useState<DiferenciaPrecioStock[]>([]);
  const [escannerAbierto, setEscannerAbierto] = useState(false);
  const [panelCelular, setPanelCelular] = useState(false);
  const [productoDestacadoId, setProductoDestacadoId] = useState<string | null>(null);
  const [ultimoEscaneoMsg, setUltimoEscaneoMsg] = useState<string | null>(null);
  const [escaneoCantidad, setEscaneoCantidad] = useState<{
    productoId: string;
    codigo: string;
    nombre: string;
    stockSistema: number;
    cantidad: string;
  } | null>(null);

  useEffect(() => setMounted(true), []);

  const filtrosActivos = useMemo(
    () => ({
      categorias:
        categorias.length > 0 && categoriasElegidas.length === categorias.length
          ? undefined
          : categoriasElegidas,
      familias: familiasElegidas.length === 2 ? undefined : familiasElegidas,
      marca: marcaFiltro || undefined,
      proveedor: proveedorFiltro || undefined,
      filtroTienda,
    }),
    [categorias, categoriasElegidas, familiasElegidas, marcaFiltro, proveedorFiltro, filtroTienda]
  );

  const productosFiltrados = useMemo(
    () => filtrarProductosControl(todosProductos, filtrosActivos),
    [todosProductos, filtrosActivos]
  );

  const cargarProductos = useCallback(async () => {
    if (!negocioID) return;
    setCargando(true);
    setError(null);
    try {
      const snap = await getDocs(
        collection(db, `negocios/${negocioID}/stockRepuestos`)
      );
      const lista = snap.docs.map((d) =>
        docAProductoControlStock(d.id, d.data() as Record<string, unknown>)
      );
      setTodosProductos(lista);
      const nombresCategoria = fusionarCategoriasUnicas(lista.map((p) => p.categoria));
      setCategorias(nombresCategoria);
      setCategoriasElegidas(nombresCategoria);
      setFamiliasElegidas(["Android", "iPhone"]);
      setMarcas(fusionarValoresUnicos(lista.map((p) => p.marca)));
      setProveedores(fusionarValoresUnicos(lista.map((p) => p.proveedor)));
    } catch (e) {
      console.error(e);
      setError("No se pudo cargar el stock.");
    } finally {
      setCargando(false);
    }
  }, [negocioID]);

  useEffect(() => {
    if (abierto && negocioID) {
      setPaso("config");
      setBusquedaConteo("");
      setDiferencias([]);
      setDiferenciasPrecio([]);
      setLineas([]);
      setCategoriasElegidas([]);
      setFamiliasElegidas(["Android", "iPhone"]);
      setMarcaFiltro("");
      setProveedorFiltro("");
      setFiltroTienda("todos");
      void cargarProductos();
    }
  }, [abierto, negocioID, cargarProductos]);

  const subtituloFiltros = useMemo(
    () => subtituloFiltrosControl(filtrosActivos),
    [filtrosActivos]
  );

  const lineasVisibles = useMemo(() => {
    const q = busquedaConteo.trim().toLowerCase();
    if (!q) return lineas;
    return lineas.filter((l) => {
      const blob = [
        l.producto.codigo,
        l.producto.producto,
        l.producto.marca,
        l.producto.proveedor,
        l.producto.categoria,
        l.producto.familia,
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [lineas, busquedaConteo]);

  const statsConteo = useMemo(() => {
    const contados = lineas.filter((l) => l.contado).length;
    const difs = calcularDiferenciasConteo(lineas);
    const difsPrecio = calcularDiferenciasPrecio(lineas);
    return {
      total: lineas.length,
      contados,
      pendientes: lineas.length - contados,
      diferencias: difs.length,
      precios: difsPrecio.length,
    };
  }, [lineas]);

  const handleImprimir = () => {
    if (productosFiltrados.length === 0) {
      alert("No hay productos con esos filtros.");
      return;
    }
    const html = generarHtmlImpresionControlStock({
      titulo: "Control de stock — Repuestos",
      subtitulo: subtituloFiltros,
      productos: productosFiltrados,
      mostrarTienda: filtroTienda === "todos",
    });
    const ok = imprimirControlStock(html);
    if (!ok) alert("Permití ventanas emergentes para imprimir.");
  };

  const iniciarConteo = () => {
    if (productosFiltrados.length === 0) {
      alert("No hay productos con esos filtros.");
      return;
    }
    setLineas(crearLineasConteo(productosFiltrados));
    setBusquedaConteo("");
    setPaso("conteo");
  };

  const toggleContado = (id: string) => {
    setLineas((prev) =>
      prev.map((l) =>
        l.producto.id === id
          ? {
              ...l,
              contado: !l.contado,
              stockReal: l.stockReal || String(l.producto.cantidad),
            }
          : l
      )
    );
  };

  const alternarCategoria = (categoria: string) => {
    setCategoriasElegidas((prev) =>
      prev.includes(categoria) ? prev.filter((item) => item !== categoria) : [...prev, categoria]
    );
  };

  const alternarFamilia = (familia: FamiliaModelo) => {
    setFamiliasElegidas((prev) =>
      prev.includes(familia) ? prev.filter((item) => item !== familia) : [...prev, familia]
    );
  };

  const marcados = lineas.filter((linea) => linea.contado);
  const unidadesFiltradas = sumaCantidades(productosFiltrados);
  const unidadesMarcadas = sumaCantidades(marcados.map((linea) => linea.producto));
  const unidadesEnConteo = sumaCantidades(lineas.map((linea) => linea.producto));

  const eliminarMarcados = async () => {
    if (!negocioID || marcados.length === 0) return;
    setEliminando(true);
    try {
      const ids = marcados.map((linea) => linea.producto.id);
      const CHUNK = 450;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const batch = writeBatch(db);
        for (const id of ids.slice(i, i + CHUNK)) {
          batch.delete(doc(db, `negocios/${negocioID}/stockRepuestos`, id));
        }
        await batch.commit();
      }
      const quedan = new Set(ids);
      setLineas((prev) => prev.filter((linea) => !quedan.has(linea.producto.id)));
      setTodosProductos((prev) => prev.filter((producto) => !quedan.has(producto.id)));
      setConfirmandoBorrado(false);
      onStockActualizado?.();
    } catch (e) {
      console.error(e);
      alert("No se pudieron eliminar los productos.");
    } finally {
      setEliminando(false);
    }
  };

  const marcarTodosContados = () => {
    setLineas((prev) =>
      prev.map((l) => ({
        ...l,
        contado: true,
        stockReal: l.stockReal || String(l.producto.cantidad),
      }))
    );
  };

  const actualizarStockReal = (id: string, valor: string) => {
    setLineas((prev) =>
      prev.map((l) =>
        l.producto.id === id ? { ...l, stockReal: valor } : l
      )
    );
  };

  const aplicarEscaneoControl = useCallback(
    (raw: string) => {
      const codigo = normalizarCodigoEscaneado(raw);
      if (!codigo) return;

      const desdeUrl = parsearUrlProductoStock(codigo);
      const c = codigo.toLowerCase();

      const idx = lineas.findIndex((l) => {
        const p = l.producto;
        if (desdeUrl?.id && p.id === desdeUrl.id) return true;
        if (p.id.toLowerCase() === c) return true;
        if (p.codigo.toLowerCase() === c) return true;
        if (p.codigoBarras && p.codigoBarras.toLowerCase() === c) return true;
        return false;
      });

      if (idx < 0) {
        setUltimoEscaneoMsg(`No está en este conteo: ${codigo}`);
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          navigator.vibrate?.(80);
        }
        return;
      }

      const linea = lineas[idx];
      const cantidadInicial = linea.contado
        ? String(parseStockReal(linea.stockReal, linea.producto.cantidad))
        : "";

      setEscannerAbierto(false);
      setEscaneoCantidad({
        productoId: linea.producto.id,
        codigo: linea.producto.codigo,
        nombre: linea.producto.producto,
        stockSistema: linea.producto.cantidad,
        cantidad: cantidadInicial,
      });
      setBusquedaConteo(linea.producto.codigo || "");
      setProductoDestacadoId(linea.producto.id);
      setUltimoEscaneoMsg(`Encontrado: ${linea.producto.producto}`);
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        navigator.vibrate?.(30);
      }
    },
    [lineas]
  );

  const confirmarCantidadEscaneada = (yEscanearOtro = false) => {
    if (!escaneoCantidad) return;
    const n = parseStockReal(escaneoCantidad.cantidad, NaN);
    if (!Number.isFinite(n) || n < 0) {
      alert("Ingresá una cantidad válida (0 o más).");
      return;
    }
    const id = escaneoCantidad.productoId;
    const nombre = escaneoCantidad.nombre;
    const sist = escaneoCantidad.stockSistema;

    setLineas((prev) =>
      prev.map((l) =>
        l.producto.id === id
          ? { ...l, contado: true, stockReal: String(n) }
          : l
      )
    );
    setUltimoEscaneoMsg(
      `${nombre}: contado ${n} (sist. ${sist}${n !== sist ? ` · diff ${n - sist > 0 ? "+" : ""}${n - sist}` : ""})`
    );
    setEscaneoCantidad(null);
    setTimeout(() => {
      document
        .querySelector(`[data-control-id="${id}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    setTimeout(() => setProductoDestacadoId(null), 2500);
    if (yEscanearOtro && (esEquipoConCamara() || !panelCelular)) {
      setTimeout(() => setEscannerAbierto(true), 80);
    }
  };

  const actualizarPrecio = (
    id: string,
    campo: "precioUsd" | "precioArs",
    valor: string
  ) => {
    setLineas((prev) =>
      prev.map((l) =>
        l.producto.id === id ? { ...l, [campo]: valor } : l
      )
    );
  };

  const irAResumen = () => {
    setDiferencias(calcularDiferenciasConteo(lineas));
    setDiferenciasPrecio(calcularDiferenciasPrecio(lineas));
    setPaso("resumen");
  };

  const aplicarCorrecciones = async () => {
    if (!negocioID) return;
    const totalCambios = diferencias.length + diferenciasPrecio.length;
    if (totalCambios === 0) return;

    const ok = confirm(
      `¿Aplicar ${diferencias.length} cambio(s) de stock y ${diferenciasPrecio.length} de precio?`
    );
    if (!ok) return;

    setAplicando(true);
    try {
      const batch = writeBatch(db);
      const porId = new Map<string, Record<string, unknown>>();

      for (const d of diferencias) {
        porId.set(d.id, {
          ...(porId.get(d.id) || {}),
          cantidad: d.stockReal,
        });
      }
      for (const d of diferenciasPrecio) {
        porId.set(d.id, {
          ...(porId.get(d.id) || {}),
          precio1: d.precio1,
          precio1Pesos: d.precio1Pesos,
        });
      }

      for (const [id, patch] of Array.from(porId.entries())) {
        batch.update(doc(db, `negocios/${negocioID}/stockRepuestos`, id), {
          ...patch,
          ultimaActualizacion: serverTimestamp(),
        });
      }

      await batch.commit();
      onStockActualizado?.();
      alert("Cambios aplicados correctamente.");
      onCerrar();
    } catch (e) {
      console.error(e);
      alert("Error al aplicar correcciones.");
    } finally {
      setAplicando(false);
    }
  };

  if (!abierto || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[200] flex flex-col bg-[#f8f9fa] text-[#2c3e50]">
      {/* Header */}
      <header className="flex-shrink-0 border-b border-[#ecf0f1] bg-white px-4 py-3 shadow-sm safe-area-top">
        <div className="mx-auto flex max-w-4xl items-center gap-3">
          <button
            type="button"
            onClick={() => {
              if (paso === "conteo") setPaso("config");
              else if (paso === "resumen") setPaso("conteo");
              else onCerrar();
            }}
            className="rounded-xl border border-[#ecf0f1] px-3 py-2 text-sm font-medium hover:bg-[#f8f9fa]"
          >
            {paso === "config" ? "✕ Cerrar" : "← Volver"}
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold">
              {paso === "config" && "Control de stock"}
              {paso === "conteo" && "Conteo de stock"}
              {paso === "resumen" && "Resumen de diferencias"}
            </h2>
            <p className="truncate text-xs text-[#7f8c8d]">{subtituloFiltros}</p>
          </div>
          {paso === "conteo" && (
            <div className="text-right text-xs font-semibold">
              <div className="text-[#27ae60]">
                {statsConteo.contados}/{statsConteo.total} contados
              </div>
              {statsConteo.diferencias > 0 && (
                <div className="text-[#e67e22]">
                  {statsConteo.diferencias} con diferencia
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Config */}
      {paso === "config" && (
        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-lg space-y-5">
            {cargando ? (
              <div className="py-12 text-center text-[#7f8c8d]">
                Cargando stock...
              </div>
            ) : error ? (
              <div className="rounded-xl border border-[#e74c3c]/30 bg-[#fdecea] p-4 text-[#c0392b]">
                {error}
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-[#ecf0f1] bg-white p-5 shadow-sm space-y-4">
                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="text-sm font-semibold">Modelo</label>
                      <button
                        type="button"
                        onClick={() => setFamiliasElegidas(["Android", "iPhone"])}
                        className="text-xs font-semibold text-[#2980b9]"
                      >
                        Ambos
                      </button>
                    </div>
                    <p className="mb-2 text-xs text-[#7f8c8d]">
                      iPhone es lo que dice iPhone en el producto o la categoría. El resto entra como Android.
                    </p>
                    <div className="space-y-1 rounded-xl border-2 border-[#ecf0f1] bg-[#f8f9fa] p-2">
                      {(["Android", "iPhone"] as const).map((familia) => (
                        <label key={familia} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white">
                          <input
                            type="checkbox"
                            checked={familiasElegidas.includes(familia)}
                            onChange={() => alternarFamilia(familia)}
                            className="h-4 w-4"
                          />
                          <span className="text-sm">{familia}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="text-sm font-semibold">Categorías</label>
                      <span className="flex gap-3">
                        <button
                          type="button"
                          onClick={() => setCategoriasElegidas(categorias)}
                          className="text-xs font-semibold text-[#2980b9]"
                        >
                          Todas
                        </button>
                        <button
                          type="button"
                          onClick={() => setCategoriasElegidas([])}
                          className="text-xs font-semibold text-[#7f8c8d]"
                        >
                          Ninguna
                        </button>
                      </span>
                    </div>
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border-2 border-[#ecf0f1] bg-[#f8f9fa] p-2">
                      {categorias.length === 0 ? (
                        <p className="px-2 py-2 text-sm text-[#7f8c8d]">No hay categorías.</p>
                      ) : (
                        categorias.map((categoria) => (
                          <label key={categoria} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white">
                            <input
                              type="checkbox"
                              checked={categoriasElegidas.includes(categoria)}
                              onChange={() => alternarCategoria(categoria)}
                              className="h-4 w-4"
                            />
                            <span className="text-sm">{categoria}</span>
                          </label>
                        ))
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-semibold">
                      Marca
                    </label>
                    <select
                      value={marcaFiltro}
                      onChange={(e) => setMarcaFiltro(e.target.value)}
                      className="w-full rounded-xl border-2 border-[#ecf0f1] bg-[#f8f9fa] px-3 py-3 text-base focus:border-[#3498db] focus:outline-none"
                    >
                      <option value="">Todas las marcas</option>
                      {marcas.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-sm font-semibold">
                      Proveedor
                    </label>
                    <select
                      value={proveedorFiltro}
                      onChange={(e) => setProveedorFiltro(e.target.value)}
                      className="w-full rounded-xl border-2 border-[#ecf0f1] bg-[#f8f9fa] px-3 py-3 text-base focus:border-[#3498db] focus:outline-none"
                    >
                      <option value="">Todos los proveedores</option>
                      {proveedores.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-semibold">
                      Alcance tienda web
                    </label>
                    <div className="grid gap-2">
                      {(
                        [
                          ["todos", "Todo el stock"],
                          ["tienda", "Solo aptos para tienda web 🌐"],
                          ["no_tienda", "Solo NO publicados en tienda"],
                        ] as const
                      ).map(([val, label]) => (
                        <label
                          key={val}
                          className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 px-4 py-3 transition-colors ${
                            filtroTienda === val
                              ? "border-[#3498db] bg-[#ebf3fd]"
                              : "border-[#ecf0f1] hover:bg-[#f8f9fa]"
                          }`}
                        >
                          <input
                            type="radio"
                            name="filtroTienda"
                            checked={filtroTienda === val}
                            onChange={() => setFiltroTienda(val)}
                            className="h-5 w-5"
                          />
                          <span className="text-sm font-medium">{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#f8f9fa] px-4 py-3 text-sm text-[#7f8c8d]">
                    <strong className="text-[#2c3e50]">
                      {productosFiltrados.length}
                    </strong>{" "}
                    productos ·{" "}
                    <strong className="text-[#2c3e50]">{unidadesFiltradas}</strong>{" "}
                    unidades
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleImprimir}
                    disabled={productosFiltrados.length === 0}
                    className="rounded-2xl border-2 border-[#9b59b6] bg-[#f4ecf7] px-4 py-4 text-left transition hover:bg-[#ebdef0] disabled:opacity-50"
                  >
                    <div className="text-2xl mb-1">🖨️</div>
                    <div className="font-bold text-[#7d3c98]">
                      Imprimir listado
                    </div>
                    <div className="text-xs text-[#7f8c8d] mt-1">
                      Formato compacto A4 con casillas para tildar
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={iniciarConteo}
                    disabled={productosFiltrados.length === 0}
                    className="rounded-2xl border-2 border-[#3498db] bg-[#ebf3fd] px-4 py-4 text-left transition hover:bg-[#d6eaff] disabled:opacity-50"
                  >
                    <div className="text-2xl mb-1">📋</div>
                    <div className="font-bold text-[#2980b9]">
                      Contar en iPad / tablet
                    </div>
                    <div className="text-xs text-[#7f8c8d] mt-1">
                      Contá stock y ajustá precios unitarios USD / ARS
                    </div>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Conteo iPad */}
      {paso === "conteo" && (
        <>
          <div className="flex-shrink-0 border-b border-[#ecf0f1] bg-white px-4 py-2">
            <div className="mx-auto flex max-w-4xl flex-wrap gap-2">
              <input
                type="search"
                value={busquedaConteo}
                onChange={(e) => setBusquedaConteo(e.target.value)}
                placeholder="Buscar en el conteo..."
                className="min-w-[200px] flex-1 rounded-xl border-2 border-[#ecf0f1] px-3 py-2 text-base focus:border-[#3498db] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (esEquipoConCamara()) setEscannerAbierto(true);
                  else setPanelCelular(true);
                }}
                className="rounded-xl bg-gradient-to-r from-[#2c3e50] to-[#34495e] px-3 py-2 text-sm font-semibold text-white shadow"
              >
                📷 Escanear
              </button>
              <button
                type="button"
                onClick={marcarTodosContados}
                className="rounded-xl border border-[#27ae60] bg-[#d5f4e6] px-3 py-2 text-sm font-semibold text-[#229954]"
              >
                Marcar todos
              </button>
              <button
                type="button"
                onClick={() => setConfirmandoBorrado(true)}
                disabled={marcados.length === 0 || eliminando}
                className="rounded-xl border border-[#e74c3c] bg-[#fdecea] px-3 py-2 text-sm font-semibold text-[#c0392b] disabled:opacity-40"
              >
                Eliminar marcados ({marcados.length} · {unidadesMarcadas} u.)
              </button>
            </div>
            {ultimoEscaneoMsg ? (
              <p className="mx-auto mt-2 max-w-4xl text-xs font-medium text-[#2c3e50] bg-[#eef6ff] border border-blue-100 rounded-lg px-3 py-1.5">
                {ultimoEscaneoMsg}
              </p>
            ) : null}
          </div>

          <div className="flex-1 overflow-y-auto px-2 py-2 sm:px-4">
            <ul className="mx-auto max-w-4xl space-y-2 pb-32">
              {lineasVisibles.map((linea) => {
                const stockSistema = linea.producto.cantidad;
                const stockRealNum = parseStockReal(
                  linea.stockReal,
                  stockSistema
                );
                const hayDiff =
                  linea.contado && stockRealNum !== stockSistema;
                const origPrecios = preciosUnitariosDesdeProducto(linea.producto);
                const usdNum = Number(String(linea.precioUsd).replace(",", ".")) || 0;
                const arsNum = Number(String(linea.precioArs).replace(",", ".")) || 0;
                const hayDiffPrecio =
                  Math.abs(usdNum - origPrecios.usd) > 0.004 ||
                  Math.round(arsNum) !== Math.round(origPrecios.ars);

                return (
                  <li
                    key={linea.producto.id}
                    data-control-id={linea.producto.id}
                    className={`rounded-2xl border-2 bg-white p-3 sm:p-4 transition-colors ${
                      productoDestacadoId === linea.producto.id
                        ? "border-[#3498db] ring-2 ring-[#3498db]/40 bg-[#ebf5fb]"
                        : linea.contado
                        ? hayDiff || hayDiffPrecio
                          ? "border-[#e67e22] bg-[#fef9f3]"
                          : "border-[#27ae60] bg-[#f8fdf9]"
                        : "border-[#ecf0f1]"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => toggleContado(linea.producto.id)}
                        className={`flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl border-2 text-xl transition-colors touch-manipulation ${
                          linea.contado
                            ? "border-[#27ae60] bg-[#27ae60] text-white"
                            : "border-[#bdc3c7] bg-white text-transparent"
                        }`}
                        aria-label={
                          linea.contado ? "Contado" : "Marcar como contado"
                        }
                      >
                        ✓
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 mb-0.5">
                          <span className="font-mono text-xs font-bold text-[#7f8c8d]">
                            {linea.producto.codigo}
                          </span>
                          {linea.producto.publicarEnCatalogoWeb && (
                            <span className="text-xs">🌐</span>
                          )}
                          <span className="rounded-full bg-[#ecf0f1] px-2 py-0.5 text-[10px] font-semibold uppercase">
                            {linea.producto.categoria}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              linea.producto.moneda === "USD"
                                ? "bg-[#ebf5fb] text-[#2980b9]"
                                : "bg-[#eafaf1] text-[#1e8449]"
                            }`}
                          >
                            {linea.producto.moneda}
                          </span>
                        </div>
                        <p className="font-semibold text-[#2c3e50] leading-snug">
                          {linea.producto.producto}
                          {linea.producto.marca && (
                            <span className="font-normal text-[#7f8c8d]">
                              {" "}
                              · {linea.producto.marca}
                            </span>
                          )}
                        </p>

                        <div className="mt-2 grid grid-cols-2 gap-2 max-w-xs">
                          <label className="block">
                            <span className="text-[10px] uppercase font-semibold text-[#2980b9]">
                              Precio USD
                            </span>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              inputMode="decimal"
                              value={linea.precioUsd}
                              onChange={(e) =>
                                actualizarPrecio(
                                  linea.producto.id,
                                  "precioUsd",
                                  e.target.value
                                )
                              }
                              className={`mt-0.5 w-full rounded-lg border-2 px-2 py-1.5 text-sm font-semibold focus:outline-none touch-manipulation ${
                                hayDiffPrecio && Math.abs(usdNum - origPrecios.usd) > 0.004
                                  ? "border-[#8e44ad] bg-[#f5eef8] text-[#6c3483]"
                                  : "border-[#ecf0f1] bg-[#f8f9fa]"
                              }`}
                            />
                          </label>
                          <label className="block">
                            <span className="text-[10px] uppercase font-semibold text-[#1e8449]">
                              Precio ARS
                            </span>
                            <input
                              type="number"
                              min={0}
                              step="1"
                              inputMode="numeric"
                              value={linea.precioArs}
                              onChange={(e) =>
                                actualizarPrecio(
                                  linea.producto.id,
                                  "precioArs",
                                  e.target.value
                                )
                              }
                              className={`mt-0.5 w-full rounded-lg border-2 px-2 py-1.5 text-sm font-semibold focus:outline-none touch-manipulation ${
                                hayDiffPrecio && Math.round(arsNum) !== Math.round(origPrecios.ars)
                                  ? "border-[#8e44ad] bg-[#f5eef8] text-[#6c3483]"
                                  : "border-[#ecf0f1] bg-[#f8f9fa]"
                              }`}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="flex flex-shrink-0 items-center gap-2">
                        <div className="text-center">
                          <div className="text-[10px] uppercase text-[#95a5a6]">
                            Sistema
                          </div>
                          <div className="text-lg font-black text-[#2c3e50]">
                            {stockSistema}
                          </div>
                        </div>
                        <div className="text-[#bdc3c7]">→</div>
                        <div className="text-center">
                          <div className="text-[10px] uppercase text-[#95a5a6]">
                            Real
                          </div>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={linea.stockReal}
                            onChange={(e) =>
                              actualizarStockReal(
                                linea.producto.id,
                                e.target.value
                              )
                            }
                            onFocus={() => {
                              if (!linea.contado) toggleContado(linea.producto.id);
                            }}
                            className={`w-16 rounded-xl border-2 px-2 py-2 text-center text-lg font-bold focus:outline-none touch-manipulation ${
                              hayDiff
                                ? "border-[#e67e22] bg-[#fdebd0] text-[#d35400]"
                                : "border-[#ecf0f1] bg-[#f8f9fa]"
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <footer className="fixed bottom-0 left-0 right-0 border-t border-[#ecf0f1] bg-white px-4 py-3 shadow-[0_-4px_20px_rgba(0,0,0,0.08)] safe-area-bottom">
            <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
              <div className="text-sm">
                <span className="font-bold text-[#27ae60]">
                  {statsConteo.contados}
                </span>{" "}
                contados ·{" "}
                <span className="font-bold text-[#7f8c8d]">
                  {statsConteo.pendientes}
                </span>{" "}
                pendientes ·{" "}
                <span className="font-bold text-[#2c3e50]">{unidadesEnConteo}</span>{" "}
                unidades
                {statsConteo.diferencias > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="font-bold text-[#e67e22]">
                      {statsConteo.diferencias} stock
                    </span>
                  </>
                )}
                {statsConteo.precios > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="font-bold text-[#8e44ad]">
                      {statsConteo.precios} precios
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={irAResumen}
                disabled={statsConteo.contados === 0 && statsConteo.precios === 0}
                className="rounded-xl bg-[#3498db] px-6 py-3 text-base font-bold text-white shadow-lg disabled:opacity-50 touch-manipulation"
              >
                Ver resumen →
              </button>
            </div>
          </footer>
        </>
      )}

      {/* Resumen */}
      {paso === "resumen" && (
        <div className="flex-1 overflow-y-auto px-4 py-6 pb-24">
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-[#ecf0f1] bg-white p-4 text-center">
                <div className="text-2xl font-black text-[#3498db]">
                  {statsConteo.total}
                </div>
                <div className="text-xs text-[#7f8c8d]">Total</div>
              </div>
              <div className="rounded-xl border border-[#27ae60]/30 bg-[#d5f4e6] p-4 text-center">
                <div className="text-2xl font-black text-[#27ae60]">
                  {statsConteo.contados}
                </div>
                <div className="text-xs text-[#229954]">Contados</div>
              </div>
              <div className="rounded-xl border border-[#e67e22]/30 bg-[#fdebd0] p-4 text-center">
                <div className="text-2xl font-black text-[#e67e22]">
                  {diferencias.length}
                </div>
                <div className="text-xs text-[#d35400]">Stock</div>
              </div>
              <div className="rounded-xl border border-[#8e44ad]/30 bg-[#f5eef8] p-4 text-center">
                <div className="text-2xl font-black text-[#8e44ad]">
                  {diferenciasPrecio.length}
                </div>
                <div className="text-xs text-[#6c3483]">Precios</div>
              </div>
            </div>

            {statsConteo.pendientes > 0 && (
              <div className="rounded-xl border border-[#f39c12]/30 bg-[#fef3cd] px-4 py-3 text-sm text-[#d68910]">
                ⚠️ Quedan {statsConteo.pendientes} productos sin contar. Podés
                volver y completarlos, o aplicar solo las correcciones detectadas.
              </div>
            )}

            {diferencias.length === 0 && diferenciasPrecio.length === 0 ? (
              <div className="rounded-2xl border border-[#27ae60]/30 bg-[#d5f4e6] p-8 text-center">
                <div className="text-4xl mb-2">✅</div>
                <p className="font-bold text-[#229954]">
                  Sin cambios de stock ni precios
                </p>
                <p className="text-sm text-[#27ae60] mt-1">
                  El stock real y los precios coinciden con el sistema
                </p>
              </div>
            ) : (
              <>
                {diferencias.length > 0 && (
              <div className="rounded-2xl border border-[#ecf0f1] bg-white overflow-hidden">
                <div className="border-b border-[#ecf0f1] px-4 py-3 font-bold">
                  Productos con diferencia de stock
                </div>
                <ul className="divide-y divide-[#ecf0f1]">
                  {diferencias.map((d) => (
                    <li
                      key={d.id}
                      className="flex flex-wrap items-center gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-mono text-xs text-[#7f8c8d]">
                          {d.codigo}
                        </div>
                        <div className="font-semibold truncate">{d.producto}</div>
                        <div className="text-xs text-[#95a5a6]">
                          {d.categoria}
                        </div>
                      </div>
                      <div className="text-center text-sm">
                        <div className="text-[#7f8c8d]">Sistema</div>
                        <div className="font-bold">{d.stockSistema}</div>
                      </div>
                      <div className="text-[#bdc3c7]">→</div>
                      <div className="text-center text-sm">
                        <div className="text-[#7f8c8d]">Real</div>
                        <div className="font-bold text-[#e67e22]">
                          {d.stockReal}
                        </div>
                      </div>
                      <div
                        className={`rounded-lg px-2 py-1 text-sm font-bold ${
                          d.diferencia > 0
                            ? "bg-[#d5f4e6] text-[#27ae60]"
                            : "bg-[#fdecea] text-[#e74c3c]"
                        }`}
                      >
                        {d.diferencia > 0 ? "+" : ""}
                        {d.diferencia}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
                )}

                {diferenciasPrecio.length > 0 && (
                  <div className="rounded-2xl border border-[#8e44ad]/20 bg-white overflow-hidden">
                    <div className="border-b border-[#ecf0f1] px-4 py-3 font-bold text-[#6c3483]">
                      Cambios de precio unitario
                    </div>
                    <ul className="divide-y divide-[#ecf0f1]">
                      {diferenciasPrecio.map((d) => (
                        <li
                          key={d.id}
                          className="flex flex-wrap items-center gap-3 px-4 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-xs text-[#7f8c8d]">
                              {d.codigo}
                            </div>
                            <div className="font-semibold truncate">{d.producto}</div>
                            <div className="text-xs text-[#95a5a6]">
                              Moneda base: {d.moneda}
                            </div>
                          </div>
                          <div className="text-right text-sm">
                            <div className="text-[#7f8c8d]">Antes</div>
                            <div className="font-medium">
                              {d.moneda === "USD"
                                ? `U$D ${d.precio1Antes}`
                                : `$ ${d.precio1Antes.toLocaleString("es-AR")}`}
                              <span className="text-[#95a5a6] text-xs">
                                {" "}
                                / $ {d.precio1PesosAntes.toLocaleString("es-AR")}
                              </span>
                            </div>
                          </div>
                          <div className="text-[#bdc3c7]">→</div>
                          <div className="text-right text-sm">
                            <div className="text-[#7f8c8d]">Nuevo</div>
                            <div className="font-bold text-[#8e44ad]">
                              {d.moneda === "USD"
                                ? `U$D ${d.precio1}`
                                : `$ ${d.precio1.toLocaleString("es-AR")}`}
                              <span className="text-[#6c3483] text-xs font-semibold">
                                {" "}
                                / $ {d.precio1Pesos.toLocaleString("es-AR")}
                              </span>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            <div className="flex flex-wrap gap-3 pt-2">
              {(diferencias.length > 0 || diferenciasPrecio.length > 0) && (
                <button
                  type="button"
                  onClick={aplicarCorrecciones}
                  disabled={aplicando}
                  className="flex-1 rounded-xl bg-[#27ae60] px-4 py-3 font-bold text-white disabled:opacity-50 touch-manipulation"
                >
                  {aplicando
                    ? "Aplicando..."
                    : `Aplicar cambios (${diferencias.length + diferenciasPrecio.length})`}
                </button>
              )}
              <button
                type="button"
                onClick={onCerrar}
                className="rounded-xl border-2 border-[#ecf0f1] px-4 py-3 font-semibold hover:bg-white touch-manipulation"
              >
                {diferencias.length > 0 || diferenciasPrecio.length > 0
                  ? "Cerrar sin aplicar"
                  : "Cerrar"}
              </button>
            </div>
          </div>
        </div>
      )}

      <PanelEscanerCodigo
        negocioID={negocioID}
        abierto={panelCelular}
        onCerrar={() => setPanelCelular(false)}
        onCodigo={aplicarEscaneoControl}
        onCamaraLocal={() => setEscannerAbierto(true)}
      />

      <EscanerCodigoBarras
        abierto={escannerAbierto}
        titulo="Control de stock · escanear producto"
        modo="codigo"
        onDetectado={aplicarEscaneoControl}
        onCerrar={() => setEscannerAbierto(false)}
      />

      {escaneoCantidad ? (
        <div className="fixed inset-0 z-[2147483002] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="bg-gradient-to-r from-[#2c3e50] to-[#34495e] px-4 py-3 text-white">
              <h3 className="font-bold text-base">Cantidad contada</h3>
              <p className="text-xs text-white/80">
                Escaneaste el producto · ingresá cuántos hay
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <p className="font-mono text-xs text-[#7f8c8d]">
                  {escaneoCantidad.codigo}
                </p>
                <p className="font-semibold text-[#2c3e50] leading-snug">
                  {escaneoCantidad.nombre}
                </p>
                <p className="text-sm text-[#7f8c8d] mt-1">
                  Stock sistema:{" "}
                  <span className="font-bold text-[#2c3e50]">
                    {escaneoCantidad.stockSistema}
                  </span>
                </p>
              </div>
              <label className="block">
                <span className="text-sm font-medium text-[#2c3e50]">
                  Cantidad real
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  autoFocus
                  value={escaneoCantidad.cantidad}
                  onChange={(e) =>
                    setEscaneoCantidad((prev) =>
                      prev ? { ...prev, cantidad: e.target.value } : prev
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") confirmarCantidadEscaneada(false);
                  }}
                  placeholder="Ej: 12"
                  className="mt-1 w-full rounded-xl border-2 border-[#3498db] px-4 py-3 text-2xl font-bold text-center focus:outline-none focus:ring-2 focus:ring-[#3498db]/40"
                />
              </label>
              <div className="flex gap-2">
                {[0, escaneoCantidad.stockSistema].map((n) => (
                  <button
                    key={String(n)}
                    type="button"
                    onClick={() =>
                      setEscaneoCantidad((prev) =>
                        prev ? { ...prev, cantidad: String(n) } : prev
                      )
                    }
                    className="flex-1 rounded-lg border border-[#ecf0f1] bg-[#f8f9fa] py-2 text-sm font-semibold text-[#2c3e50]"
                  >
                    {n === 0 ? "0 (sin stock)" : `= sistema (${n})`}
                  </button>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEscaneoCantidad(null)}
                  className="rounded-xl border-2 border-[#ecf0f1] px-4 py-3 font-semibold text-[#7f8c8d]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => confirmarCantidadEscaneada(false)}
                  className="flex-1 rounded-xl bg-[#27ae60] px-4 py-3 font-bold text-white"
                >
                  Confirmar
                </button>
              </div>
              <button
                type="button"
                onClick={() => confirmarCantidadEscaneada(true)}
                disabled={escaneoCantidad.cantidad.trim() === ""}
                className="w-full rounded-xl border-2 border-[#2c3e50] px-4 py-3 font-semibold text-[#2c3e50] disabled:opacity-40"
              >
                Confirmar y escanear otro
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmandoBorrado ? (
        <div className="fixed inset-0 z-[2147483003] flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
            <h3 className="text-lg font-bold text-[#2c3e50]">Eliminar del stock</h3>
            <p className="mt-2 text-sm text-[#7f8c8d]">
              Se borran {marcados.length} producto{marcados.length === 1 ? "" : "s"}, {unidadesMarcadas} unidad{unidadesMarcadas === 1 ? "" : "es"} en total. Sirve para sacarlos del sistema, por ejemplo si los vendiste al costo. No se puede deshacer.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmandoBorrado(false)}
                disabled={eliminando}
                className="rounded-xl border-2 border-[#ecf0f1] px-4 py-3 font-semibold text-[#7f8c8d]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void eliminarMarcados()}
                disabled={eliminando}
                className="flex-1 rounded-xl bg-[#e74c3c] px-4 py-3 font-bold text-white disabled:opacity-50"
              >
                {eliminando ? "Eliminando…" : "Eliminar"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
