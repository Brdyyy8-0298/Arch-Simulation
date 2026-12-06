import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AppWindow,
  Battery,
  Bell,
  Calendar,
  ChevronDown,
  ChevronUp,
  Cpu,
  File,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Home,
  Image as ImageIcon,
  LogOut,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  Music,
  Power,
  RotateCcw,
  Search,
  Settings,
  ShoppingBag,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Volume2,
  Wifi,
  X,
} from "lucide-react";
import { XfceAppWindowBody } from "./XfceApps";
import type { GuiEventSender, XfceAppEntry, XfceGuiState, XfceWindowState } from "../../types/desktop";

interface XfceDesktopProps {
  state: XfceGuiState;
  sendEvent: GuiEventSender;
}

function getWallpaperBgStyle(svgText: string, styleMode: string): React.CSSProperties {
  const base: React.CSSProperties = { backgroundColor: "#1b4975" };
  if (!svgText) return base;
  const dataUrl = `url("data:image/svg+xml;utf8,${encodeURIComponent(svgText)}")`;
  if (styleMode === "tiled") {
    return { ...base, backgroundImage: dataUrl, backgroundRepeat: "repeat", backgroundSize: "320px 180px" };
  }
  if (styleMode === "centered") {
    return { ...base, backgroundImage: dataUrl, backgroundRepeat: "no-repeat", backgroundPosition: "center", backgroundSize: "auto" };
  }
  if (styleMode === "scaled") {
    return { ...base, backgroundImage: dataUrl, backgroundRepeat: "no-repeat", backgroundPosition: "center", backgroundSize: "contain" };
  }
  return { ...base, backgroundImage: dataUrl, backgroundRepeat: "no-repeat", backgroundPosition: "center", backgroundSize: "cover" };
}

function getAppMiniIcon(appId: string, cls = "w-3.5 h-3.5") {
  switch (appId) {
    case "thunar":
      return <Folder className={cls} />;
    case "mousepad":
      return <FileText className={cls} />;
    case "xfce4-terminal":
      return <Terminal className={cls} />;
    case "xfce4-settings":
      return <Settings className={cls} />;
    case "xfce4-appfinder":
      return <Search className={cls} />;
    case "xfce4-taskmanager":
      return <Activity className={cls} />;
    case "ristretto":
      return <ImageIcon className={cls} />;
    case "parole":
      return <Music className={cls} />;
    case "orage":
      return <Calendar className={cls} />;
    case "shelly":
      return <ShoppingBag className={cls} />;
    default:
      return <AppWindow className={cls} />;
  }
}

export const XfceDesktop: React.FC<XfceDesktopProps> = ({ state, sendEvent }) => {
  const desktopRef = useRef<HTMLDivElement>(null);
  const { xfconf, wm } = state;
  const darkMode = xfconf.appearance.darkMode || xfconf.appearance.gtkTheme.toLowerCase().includes("dark");
  const isLightPanel = xfconf.appearance.gtkTheme === "Adwaita" || xfconf.appearance.gtkTheme === "Xfce-4.6";

  const appMenuRef = useRef<HTMLDivElement>(null);
  const appMenuBtnRef = useRef<HTMLButtonElement>(null);
  const clockPopRef = useRef<HTMLDivElement>(null);
  const clockBtnRef = useRef<HTMLButtonElement>(null);
  const notifyPopRef = useRef<HTMLDivElement>(null);
  const notifyBtnRef = useRef<HTMLButtonElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  const [selectedIcon, setSelectedIcon] = useState<string | null>(null);
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  const [menuCategory, setMenuCategory] = useState<string>("All");
  const [menuQuery, setMenuQuery] = useState("");
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [clockOpen, setClockOpen] = useState(false);
  const [panelHovered, setPanelHovered] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [desktopModal, setDesktopModal] = useState<null | "mkdir" | "touch">(null);
  const [modalInput, setModalInput] = useState("");
  const [clockStr, setClockStr] = useState(() =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  );
  const [altTabActive, setAltTabActive] = useState(false);
  const [pendingFocus, setPendingFocus] = useState<{
    targetId: string;
    baseFocusedId: string | null;
  } | null>(null);

  // Smooth local drag/resize state + pending commit coordinates (prevents snap-back flicker)
  const [dragState, setDragState] = useState<{
    winId: string;
    x: number;
    y: number;
    unmaximized?: boolean;
    snapPreview: "none" | "left" | "right" | "top";
  } | null>(null);
  const [resizeState, setResizeState] = useState<{
    winId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [pendingGeom, setPendingGeom] = useState<
    Record<string, { x: number; y: number; width: number; height: number; unmaximized?: boolean }>
  >({});

  const dragSessionRef = useRef<{
    winId: string;
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    wasMaximized: boolean;
    moved: boolean;
    curX: number;
    curY: number;
    curSnap: "none" | "left" | "right" | "top";
    areaW: number;
    areaH: number;
    areaLeft: number;
    areaTop: number;
  } | null>(null);

  const resizeSessionRef = useRef<{
    winId: string;
    pointerId: number;
    edges: { right?: boolean; bottom?: boolean; left?: boolean };
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    curX: number;
    curY: number;
    curW: number;
    curH: number;
    moved: boolean;
    areaW: number;
    areaH: number;
  } | null>(null);

  useEffect(() => {
    if (!pendingFocus) return;
    if (wm.focusedId !== pendingFocus.baseFocusedId) {
      setPendingFocus(null);
      return;
    }
    const t = window.setTimeout(() => setPendingFocus(null), 1000);
    return () => window.clearTimeout(t);
  }, [pendingFocus, wm.focusedId]);

  // Clear pending local geometry overrides only once authoritative server snapshot matches
  useEffect(() => {
    setPendingGeom((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const id of keys) {
        const pg = next[id];
        const w = wm.windows.find((win) => win.id === id);
        if (
          !w ||
          (w.x === pg.x &&
            w.y === pg.y &&
            w.width === pg.width &&
            w.height === pg.height &&
            (!pg.unmaximized || !w.maximized))
        ) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [wm.windows]);

  useEffect(() => {
    if (Object.keys(pendingGeom).length === 0) return;
    const t = window.setTimeout(() => setPendingGeom({}), 1200);
    return () => window.clearTimeout(t);
  }, [pendingGeom]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockStr(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  // Dismiss open popups cleanly on single pointerdown outside them without blocking target clicks
  useEffect(() => {
    if (!appMenuOpen && !clockOpen && !notifyOpen && !contextMenu) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        appMenuOpen &&
        !appMenuRef.current?.contains(target) &&
        !appMenuBtnRef.current?.contains(target)
      ) {
        setAppMenuOpen(false);
        setMenuQuery("");
      }
      if (
        clockOpen &&
        !clockPopRef.current?.contains(target) &&
        !clockBtnRef.current?.contains(target)
      ) {
        setClockOpen(false);
      }
      if (
        notifyOpen &&
        !notifyPopRef.current?.contains(target) &&
        !notifyBtnRef.current?.contains(target)
      ) {
        setNotifyOpen(false);
      }
      if (contextMenu && !contextMenuRef.current?.contains(target)) {
        setContextMenu(null);
      }
    };
    window.addEventListener("pointerdown", handleOutside, { capture: true });
    return () => window.removeEventListener("pointerdown", handleOutside, { capture: true });
  }, [appMenuOpen, clockOpen, notifyOpen, contextMenu]);

  // Keyboard shortcuts matching xfconf xfce4-keyboard-shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && e.key === "F1") {
        e.preventDefault();
        setAppMenuOpen((v) => !v);
      } else if (e.altKey && !e.ctrlKey && e.key === "F2") {
        e.preventDefault();
        sendEvent("app.launch", { exec: "xfce4-appfinder" });
      } else if (e.altKey && !e.ctrlKey && e.key === "F4") {
        e.preventDefault();
        if (wm.focusedId) sendEvent("wm.close", { winId: wm.focusedId });
      } else if (e.altKey && !e.ctrlKey && e.key === "F10") {
        e.preventDefault();
        if (wm.focusedId) sendEvent("wm.maximize", { winId: wm.focusedId });
      } else if (e.altKey && !e.ctrlKey && e.key === "Tab") {
        e.preventDefault();
        setAltTabActive(true);
        sendEvent("wm.altTab", { reverse: e.shiftKey });
      } else if (e.ctrlKey && e.altKey && (e.key === "t" || e.key === "T")) {
        e.preventDefault();
        sendEvent("app.launch", { exec: "xfce4-terminal" });
      } else if (e.ctrlKey && e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        const prev = (wm.activeWorkspace - 1 + wm.workspaceCount) % wm.workspaceCount;
        sendEvent("wm.switchWorkspace", { workspace: prev });
      } else if (e.ctrlKey && e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        const next = (wm.activeWorkspace + 1) % wm.workspaceCount;
        sendEvent("wm.switchWorkspace", { workspace: next });
      } else if (e.key === "Escape") {
        setAppMenuOpen(false);
        setMenuQuery("");
        setContextMenu(null);
        setNotifyOpen(false);
        setClockOpen(false);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") {
        setAltTabActive(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [sendEvent, wm.activeWorkspace, wm.focusedId, wm.workspaceCount]);

  const activeWindows = useMemo(
    () => wm.windows.filter((w) => w.workspace === wm.activeWorkspace),
    [wm.windows, wm.activeWorkspace]
  );

  const menuCategories = useMemo(
    () => ["All", ...Array.from(new Set(state.applications.map((a) => a.category))).sort()],
    [state.applications]
  );

  const filteredMenuApps = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    return state.applications.filter((a: XfceAppEntry) => {
      if (!q && menuCategory !== "All" && a.category !== menuCategory) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.genericName.toLowerCase().includes(q) ||
        a.bin.toLowerCase().includes(q)
      );
    });
  }, [state.applications, menuCategory, menuQuery]);

  // Panel geometry
  const pos = xfconf.panel.position;
  const vertical = pos === "left" || pos === "right";
  const panelSize = Math.max(24, Math.min(48, xfconf.panel.size || 30));
  const autohideCollapsed = xfconf.panel.autohide === "always" && !panelHovered && !appMenuOpen;
  const effectivePanelPx = autohideCollapsed ? 4 : panelSize;
  const panelOpacity = (panelHovered || appMenuOpen ? xfconf.panel.enterOpacity : xfconf.panel.leaveOpacity) / 100;

  const panelInset: React.CSSProperties = {
    top: pos === "top" ? effectivePanelPx : 0,
    bottom: pos === "bottom" ? effectivePanelPx : 0,
    left: pos === "left" ? effectivePanelPx : 0,
    right: pos === "right" ? effectivePanelPx : 0,
  };

  const activeFocusedId =
    pendingFocus && pendingFocus.baseFocusedId === wm.focusedId
      ? pendingFocus.targetId
      : wm.focusedId;

  const focusWindowIfNeeded = (win: XfceWindowState) => {
    if (activeFocusedId !== win.id) {
      setPendingFocus({ targetId: win.id, baseFocusedId: wm.focusedId });
      sendEvent("wm.focus", { winId: win.id });
    }
  };

  // Pointer-capture dragging handlers (smooth continuous movement across elements/iframes)
  const onTitlePointerDown = (win: XfceWindowState, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    e.stopPropagation();
    focusWindowIfNeeded(win);

    const rect = desktopRef.current?.getBoundingClientRect();
    const areaW = rect?.width || window.innerWidth;
    const areaH = rect?.height || window.innerHeight;
    const pg = pendingGeom[win.id];
    const baseW = pg?.width ?? win.width;
    const baseH = pg?.height ?? win.height;
    const baseX = win.maximized ? Math.max(0, Math.round(e.clientX - (rect?.left || 0) - baseW / 2)) : (pg?.x ?? win.x);
    const baseY = win.maximized ? 0 : (pg?.y ?? win.y);

    dragSessionRef.current = {
      winId: win.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: baseX,
      origY: baseY,
      origW: baseW,
      origH: baseH,
      wasMaximized: win.maximized,
      moved: false,
      curX: baseX,
      curY: baseY,
      curSnap: "none",
      areaW,
      areaH,
      areaLeft: rect?.left || 0,
      areaTop: rect?.top || 0,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unsupported
    }
  };

  const onTitlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    const dx = e.clientX - sess.startX;
    const dy = e.clientY - sess.startY;
    if (!sess.moved) {
      if (Math.hypot(dx, dy) < (sess.wasMaximized ? 6 : 2)) return;
      sess.moved = true;
    }

    const minVisibleX = -sess.origW + 100;
    const maxVisibleX = sess.areaW - 100;
    sess.curX = Math.max(minVisibleX, Math.min(maxVisibleX, sess.origX + dx));
    sess.curY = Math.max(0, Math.min(sess.areaH - 36, sess.origY + dy));

    let curSnap: "none" | "left" | "right" | "top" = "none";
    if (xfconf.xfwm4.snapToBorder) {
      const relX = e.clientX - sess.areaLeft;
      const relY = e.clientY - sess.areaTop;
      if (relY <= 6) curSnap = "top";
      else if (relX <= 8) curSnap = "left";
      else if (relX >= sess.areaW - 8) curSnap = "right";
    }
    sess.curSnap = curSnap;
    setDragState({
      winId: sess.winId,
      x: sess.curX,
      y: sess.curY,
      unmaximized: sess.wasMaximized,
      snapPreview: curSnap,
    });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    dragSessionRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setDragState(null);
    if (!sess.moved) return;

    if (sess.curSnap !== "none") {
      sendEvent("wm.snap", {
        winId: sess.winId,
        side: sess.curSnap,
        screenW: Math.round(sess.areaW),
        screenH: Math.round(sess.areaH),
      });
    } else {
      const nx = Math.round(sess.curX);
      const ny = Math.round(sess.curY);
      setPendingGeom((prev) => ({
        ...prev,
        [sess.winId]: { x: nx, y: ny, width: sess.origW, height: sess.origH, unmaximized: true },
      }));
      sendEvent("wm.move", { winId: sess.winId, x: nx, y: ny });
    }
  };

  // Pointer-capture resizing handlers (left, right, bottom, bottom-right)
  const onResizePointerDown = (
    win: XfceWindowState,
    edges: { right?: boolean; bottom?: boolean; left?: boolean },
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0 || win.maximized) return;
    e.preventDefault();
    e.stopPropagation();
    focusWindowIfNeeded(win);

    const rect = desktopRef.current?.getBoundingClientRect();
    const pg = pendingGeom[win.id];
    const origX = pg?.x ?? win.x;
    const origY = pg?.y ?? win.y;
    const origW = pg?.width ?? win.width;
    const origH = pg?.height ?? win.height;

    resizeSessionRef.current = {
      winId: win.id,
      pointerId: e.pointerId,
      edges,
      startX: e.clientX,
      startY: e.clientY,
      origX,
      origY,
      origW,
      origH,
      curX: origX,
      curY: origY,
      curW: origW,
      curH: origH,
      moved: false,
      areaW: rect?.width || window.innerWidth,
      areaH: rect?.height || window.innerHeight,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = resizeSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    const dx = e.clientX - sess.startX;
    const dy = e.clientY - sess.startY;
    if (!sess.moved && Math.hypot(dx, dy) < 1) return;
    sess.moved = true;

    let nextX = sess.origX;
    let nextW = sess.origW;
    let nextH = sess.origH;

    if (sess.edges.right) {
      nextW = Math.max(320, Math.min(sess.areaW - sess.origX, sess.origW + dx));
    }
    if (sess.edges.left) {
      const candidateW = sess.origW - dx;
      if (candidateW >= 320) {
        nextW = candidateW;
        nextX = Math.max(0, sess.origX + dx);
      } else {
        nextW = 320;
        nextX = sess.origX + (sess.origW - 320);
      }
    }
    if (sess.edges.bottom) {
      nextH = Math.max(220, Math.min(sess.areaH - sess.origY, sess.origH + dy));
    }

    sess.curX = nextX;
    sess.curW = nextW;
    sess.curH = nextH;
    setResizeState({
      winId: sess.winId,
      x: nextX,
      y: sess.origY,
      width: nextW,
      height: nextH,
    });
  };

  const finishResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = resizeSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    resizeSessionRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    setResizeState(null);
    if (!sess.moved) return;

    const nx = Math.round(sess.curX);
    const ny = Math.round(sess.curY);
    const nw = Math.round(sess.curW);
    const nh = Math.round(sess.curH);
    setPendingGeom((prev) => ({
      ...prev,
      [sess.winId]: { x: nx, y: ny, width: nw, height: nh },
    }));
    sendEvent("wm.resize", {
      winId: sess.winId,
      width: nw,
      height: nh,
      ...(nx !== sess.origX ? { x: nx, y: ny } : {}),
    });
  };

  // Classic XFWM4 theme colors
  const xfwmTheme = xfconf.xfwm4.theme;
  const activeBarCls =
    xfwmTheme === "Arc-Dark"
      ? "bg-[#2f343f] text-slate-100 border-[#21252d]"
      : xfwmTheme === "Greybird-dark" || darkMode
      ? "bg-[#32363d] text-slate-100 border-[#22252a]"
      : xfwmTheme === "Default-hdpi"
      ? "bg-gradient-to-b from-[#4f84c4] to-[#2c5e9e] text-white border-[#1f4473]"
      : "bg-gradient-to-b from-[#dfdfdf] to-[#c7c7c7] text-[#262626] border-[#9d9d9d]";

  const inactiveBarCls = darkMode
    ? "bg-[#26292f] text-slate-400 border-[#1d2025]"
    : "bg-[#e3e3e3] text-[#666666] border-[#b8b8b8]";

  const panelClasses = isLightPanel
    ? "bg-[#e2e2e2] text-[#222222] border-[#b3b3b3]"
    : "bg-[#262a31] text-slate-100 border-[#171a1f]";

  const launcherIcon = (cmd: string) => {
    if (cmd === "thunar") return <Folder className="w-4 h-4 text-amber-400" />;
    if (cmd === "xfce4-terminal") return <Terminal className="w-4 h-4 text-sky-400" />;
    if (cmd === "mousepad") return <FileText className="w-4 h-4 text-emerald-400" />;
    if (cmd === "shelly") return <ShoppingBag className="w-4 h-4 text-cyan-400" />;
    return <AppWindow className="w-4 h-4" />;
  };

  return (
    <div
      className="h-screen w-screen overflow-hidden relative select-none"
      style={{ fontFamily: xfconf.appearance.fontName.split(" ").slice(0, -1).join(" ") || "inherit" }}
    >
      {/* ------------------------------------------------------------------ */}
      {/* XFCE Panel                                                         */}
      {/* ------------------------------------------------------------------ */}
      <div
        onMouseEnter={() => setPanelHovered(true)}
        onMouseLeave={() => setPanelHovered(false)}
        style={{
          opacity: panelOpacity,
          height: vertical ? "100%" : `${effectivePanelPx}px`,
          width: vertical ? `${effectivePanelPx}px` : "100%",
          top: pos === "bottom" ? undefined : 0,
          bottom: pos === "bottom" ? 0 : undefined,
          left: pos === "right" ? undefined : 0,
          right: pos === "right" ? 0 : undefined,
        }}
        className={`fixed z-40 flex ${vertical ? "flex-col py-1" : "flex-row px-1.5"} items-center gap-1 border shadow-sm transition-opacity duration-150 ${
          pos === "top" ? "border-b border-t-0 border-x-0" : pos === "bottom" ? "border-t border-b-0 border-x-0" : "border-r"
        } ${panelClasses}`}
      >
        {!autohideCollapsed &&
          xfconf.panel.plugins.map((plugin, pIdx) => {
            if (plugin === "applicationsmenu") {
              return (
                <button
                  ref={appMenuBtnRef}
                  key={`${plugin}-${pIdx}`}
                  type="button"
                  onClick={() => {
                    setAppMenuOpen((v) => !v);
                    setContextMenu(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 h-[calc(100%-4px)] rounded text-xs font-medium cursor-pointer shrink-0 ${
                    appMenuOpen ? "bg-[#3584e4] text-white" : "hover:bg-white/10"
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5 text-sky-400" />
                  {!vertical && <span>Applications</span>}
                </button>
              );
            }

            if (plugin === "launchers") {
              return (
                <div key={`${plugin}-${pIdx}`} className={`flex ${vertical ? "flex-col" : "flex-row"} items-center gap-0.5 shrink-0`}>
                  {xfconf.panel.launchers.map((cmd) => (
                    <button
                      key={cmd}
                      type="button"
                      onClick={() => sendEvent("app.launch", { exec: cmd })}
                      title={cmd}
                      className="p-1.5 rounded hover:bg-white/10 cursor-pointer"
                    >
                      {launcherIcon(cmd)}
                    </button>
                  ))}
                </div>
              );
            }

            if (plugin === "tasklist") {
              return (
                <div
                  key={`${plugin}-${pIdx}`}
                  className={`flex ${vertical ? "flex-col w-full" : "flex-row h-[calc(100%-4px)]"} items-center gap-1 min-w-0 overflow-hidden`}
                >
                  {activeWindows.map((win) => (
                    <button
                      key={win.id}
                      type="button"
                      onClick={() => sendEvent("wm.toggleTask", { winId: win.id })}
                      className={`inline-flex items-center gap-1.5 px-2 h-full max-w-[170px] rounded text-xs truncate border cursor-pointer ${
                        win.focused && !win.minimized
                          ? "bg-[#3584e4]/30 border-[#3584e4]/70 font-medium"
                          : win.minimized
                          ? "opacity-55 border-transparent italic hover:bg-white/10"
                          : "border-current/15 hover:bg-white/10"
                      }`}
                    >
                      {getAppMiniIcon(win.appId, "w-3.5 h-3.5 shrink-0")}
                      {!vertical && <span className="truncate">{win.title}</span>}
                    </button>
                  ))}
                </div>
              );
            }

            if (plugin === "separator") {
              return <div key={`${plugin}-${pIdx}`} className="flex-1" />;
            }

            if (plugin === "pager") {
              return (
                <div key={`${plugin}-${pIdx}`} className={`flex ${vertical ? "flex-col" : "flex-row"} items-center gap-0.5 px-1 shrink-0`}>
                  {Array.from({ length: wm.workspaceCount }).map((_, wsIdx) => {
                    const active = wm.activeWorkspace === wsIdx;
                    const count = wm.windows.filter((w) => w.workspace === wsIdx).length;
                    return (
                      <button
                        key={wsIdx}
                        type="button"
                        onClick={() => sendEvent("wm.switchWorkspace", { workspace: wsIdx })}
                        title={`Workspace ${wsIdx + 1}`}
                        className={`w-6 h-5 rounded text-[11px] font-mono border flex items-center justify-center relative cursor-pointer ${
                          active
                            ? "bg-[#3584e4] text-white border-[#3584e4]"
                            : "border-current/20 opacity-80 hover:bg-white/10"
                        }`}
                      >
                        <span>{wsIdx + 1}</span>
                        {count > 0 && (
                          <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-amber-400" />
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            }

            if (plugin === "systray") {
              return (
                <div key={`${plugin}-${pIdx}`} className={`flex ${vertical ? "flex-col" : "flex-row"} items-center gap-1.5 px-1.5 shrink-0`}>
                  <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                  <Volume2 className="w-3.5 h-3.5 opacity-85" />
                  {xfconf.power.showTrayIcon && (
                    <button
                      type="button"
                      onClick={() => sendEvent("app.launch", { exec: "xfce4-power-manager-settings" })}
                      className="inline-flex items-center gap-0.5 hover:text-sky-400 cursor-pointer"
                      title={`Battery: ${xfconf.power.batteryPct}%`}
                    >
                      <Battery className="w-3.5 h-3.5 text-emerald-400" />
                    </button>
                  )}
                  <button
                    ref={notifyBtnRef}
                    type="button"
                    onClick={() => setNotifyOpen((v) => !v)}
                    className="relative p-0.5 rounded hover:bg-white/10 cursor-pointer"
                    title="Notifications"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {state.notifications.length > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-sky-400" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => sendEvent("app.launch", { exec: "xfce4-panel --preferences" })}
                    className="p-0.5 rounded hover:bg-white/10 cursor-pointer"
                    title="Panel Preferences"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            }

            if (plugin === "clock") {
              return (
                <button
                  ref={clockBtnRef}
                  key={`${plugin}-${pIdx}`}
                  type="button"
                  onClick={() => setClockOpen((v) => !v)}
                  className="px-2 py-0.5 rounded hover:bg-white/10 text-xs font-mono tabular-nums cursor-pointer shrink-0"
                >
                  {clockStr}
                </button>
              );
            }

            if (plugin === "showdesktop") {
              return (
                <button
                  key={`${plugin}-${pIdx}`}
                  type="button"
                  onClick={() => sendEvent("wm.showDesktop")}
                  title="Minimize All / Show Desktop"
                  className="p-1 rounded hover:bg-white/10 cursor-pointer shrink-0"
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
              );
            }

            return null;
          })}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Applications Menu Popover                                          */}
      {/* ------------------------------------------------------------------ */}
      {appMenuOpen && (
        <div
          ref={appMenuRef}
          style={{
            top: pos === "bottom" ? undefined : effectivePanelPx + 4,
            bottom: pos === "bottom" ? effectivePanelPx + 4 : undefined,
            left: pos === "right" ? undefined : 6,
            right: pos === "right" ? effectivePanelPx + 4 : undefined,
          }}
          className={`fixed z-50 w-[440px] max-w-[95vw] h-[440px] rounded-md border shadow-2xl flex flex-col overflow-hidden text-xs ${
            darkMode ? "bg-[#22262e] border-[#383f4d] text-slate-100" : "bg-[#f4f4f4] border-[#b8b8b8] text-slate-900"
          }`}
        >
          <div className="p-2 border-b border-current/15 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 opacity-60" />
            <input
              autoFocus
              type="text"
              value={menuQuery}
              onChange={(e) => setMenuQuery(e.target.value)}
              placeholder="Search applications..."
              className="flex-1 bg-transparent outline-none"
            />
            <span className="text-[11px] opacity-60">
              {state.user}@{state.hostname}
            </span>
          </div>

          <div className="flex-1 min-h-0 flex">
            <aside className="w-36 border-r border-current/15 p-1.5 space-y-0.5 overflow-y-auto">
              {menuCategories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setMenuCategory(c)}
                  className={`w-full text-left px-2 py-1.5 rounded cursor-pointer ${
                    menuCategory === c ? "bg-[#3584e4] text-white font-medium" : "hover:bg-sky-500/15"
                  }`}
                >
                  {c}
                </button>
              ))}
            </aside>

            <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
              {filteredMenuApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => {
                    setAppMenuOpen(false);
                    setMenuQuery("");
                    sendEvent("app.launch", { exec: app.exec });
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left hover:bg-[#3584e4] hover:text-white cursor-pointer"
                >
                  <span className="truncate font-medium">{app.name}</span>
                  <span className="text-[11px] font-mono opacity-60 shrink-0">{app.bin}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="px-2.5 py-2 border-t border-current/15 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAppMenuOpen(false);
                  sendEvent("app.launch", { exec: "xfce4-settings-manager" });
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-sky-500/15 cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Settings</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAppMenuOpen(false);
                  sendEvent("app.launch", { exec: "shelly" });
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-sky-500/15 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Shelly</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setAppMenuOpen(false);
                sendEvent("session.requestLogout");
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-500/15 text-red-400 hover:bg-red-500/25 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      )}

      {/* Clock / Notifications Popovers */}
      {clockOpen && (
        <div
          ref={clockPopRef}
          style={{
            top: pos === "bottom" ? undefined : effectivePanelPx + 4,
            bottom: pos === "bottom" ? effectivePanelPx + 4 : undefined,
            right: 8,
          }}
          className={`fixed z-50 w-60 rounded-md border p-3 shadow-xl text-xs space-y-2 ${
            darkMode ? "bg-[#22262e] border-[#383f4d] text-slate-100" : "bg-white border-[#c2c2c2] text-slate-900"
          }`}
        >
          <div className="font-semibold">{new Date().toDateString()}</div>
          <div className="opacity-70">Workspace {wm.activeWorkspace + 1} of {wm.workspaceCount}</div>
          <button
            type="button"
            onClick={() => {
              setClockOpen(false);
              sendEvent("app.launch", { exec: "orage" });
            }}
            className="w-full py-1.5 rounded bg-[#3584e4] text-white cursor-pointer"
          >
            Open Orage Calendar
          </button>
        </div>
      )}

      {notifyOpen && (
        <div
          ref={notifyPopRef}
          style={{
            top: pos === "bottom" ? undefined : effectivePanelPx + 4,
            bottom: pos === "bottom" ? effectivePanelPx + 4 : undefined,
            right: 52,
          }}
          className={`fixed z-50 w-72 rounded-md border p-3 shadow-xl text-xs space-y-2 ${
            darkMode ? "bg-[#22262e] border-[#383f4d] text-slate-100" : "bg-white border-[#c2c2c2] text-slate-900"
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>Notifications</span>
            <button
              type="button"
              onClick={() => sendEvent("notify.clear")}
              className="text-[11px] text-sky-400 hover:underline cursor-pointer"
            >
              Clear
            </button>
          </div>
          {state.notifications.length === 0 ? (
            <div className="opacity-60 py-2">No new notifications.</div>
          ) : (
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {state.notifications
                .slice()
                .reverse()
                .map((n) => (
                  <div key={n.id} className="p-2 rounded border border-current/15">
                    <div className="flex justify-between font-medium">
                      <span>{n.title}</span>
                      <span className="opacity-55 font-mono">{n.time}</span>
                    </div>
                    <div className="opacity-75 mt-0.5">{n.body}</div>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Desktop Canvas (Wallpaper, Icons, Windows)                         */}
      {/* ------------------------------------------------------------------ */}
      <div
        ref={desktopRef}
        style={{
          ...panelInset,
          ...getWallpaperBgStyle(state.wallpaperSvg, xfconf.desktop.wallpaperStyle),
        }}
        onClick={() => {
          setSelectedIcon(null);
          setContextMenu(null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          const rect = desktopRef.current?.getBoundingClientRect();
          if (!rect) return;
          setContextMenu({
            x: Math.min(rect.width - 200, Math.max(8, e.clientX - rect.left)),
            y: Math.min(rect.height - 200, Math.max(8, e.clientY - rect.top)),
          });
        }}
        className="fixed z-10 overflow-hidden"
      >
        {/* Desktop Icons */}
        <div className="p-3 flex flex-col flex-wrap content-start gap-2 h-full w-fit pointer-events-none">
          {state.desktopIcons.map((ic) => {
            const isSel = selectedIcon === ic.id;
            const sz = Math.max(32, Math.min(64, xfconf.desktop.iconSize || 44));
            return (
              <button
                key={ic.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIcon(ic.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  sendEvent("desktop.openIcon", { path: ic.path, kind: ic.kind });
                }}
                className={`pointer-events-auto w-20 p-1.5 rounded flex flex-col items-center gap-1 text-center cursor-pointer ${
                  isSel ? "bg-[#3584e4]/65 ring-1 ring-white/50" : "hover:bg-white/10"
                }`}
              >
                {ic.kind === "home" && <Home style={{ width: sz * 0.72, height: sz * 0.72 }} className="text-sky-300 drop-shadow" />}
                {ic.kind === "filesystem" && <HardDrive style={{ width: sz * 0.72, height: sz * 0.72 }} className="text-slate-200 drop-shadow" />}
                {ic.kind === "trash" && <Trash2 style={{ width: sz * 0.72, height: sz * 0.72 }} className="text-slate-200 drop-shadow" />}
                {ic.kind === "folder" && <Folder style={{ width: sz * 0.72, height: sz * 0.72 }} className="text-amber-400 drop-shadow" />}
                {ic.kind === "file" && <File style={{ width: sz * 0.72, height: sz * 0.72 }} className="text-slate-100 drop-shadow" />}
                <span className="text-[11px] text-white font-medium drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] line-clamp-2 break-all">
                  {ic.name}
                </span>
              </button>
            );
          })}
        </div>

        {/* Window Snap Overlay */}
        {dragState && dragState.snapPreview !== "none" && (
          <div
            className="absolute border-2 border-sky-400 bg-sky-400/20 pointer-events-none z-20"
            style={{
              top: 0,
              left: dragState.snapPreview === "right" ? "50%" : 0,
              width: dragState.snapPreview === "top" ? "100%" : "50%",
              height: "100%",
            }}
          />
        )}

        {/* XFWM4 Windows */}
        {activeWindows
          .filter((w) => !w.minimized)
          .map((win) => {
            const pg = pendingGeom[win.id];
            const isDraggingThis = dragState?.winId === win.id;
            const isResizingThis = resizeState?.winId === win.id;
            const isMaximized =
              isDraggingThis && dragState.unmaximized
                ? false
                : pg?.unmaximized
                ? false
                : win.maximized;
            const isFocused = activeFocusedId ? activeFocusedId === win.id : win.focused;

            const x = isDraggingThis ? dragState.x : isResizingThis ? resizeState.x : pg?.x ?? win.x;
            const y = isDraggingThis ? dragState.y : isResizingThis ? resizeState.y : pg?.y ?? win.y;
            const w = isResizingThis ? resizeState.width : pg?.width ?? win.width;
            const h = isResizingThis ? resizeState.height : pg?.height ?? win.height;
            const style: React.CSSProperties = isMaximized
              ? { top: 0, left: 0, width: "100%", height: "100%", zIndex: isFocused ? 50 : win.zIndex }
              : {
                  top: y,
                  left: x,
                  width: w,
                  height: win.shaded ? 28 : h,
                  zIndex: isFocused ? 50 : win.zIndex,
                };

            return (
              <div
                key={win.id}
                style={style}
                onPointerDown={() => focusWindowIfNeeded(win)}
                onContextMenu={(e) => e.stopPropagation()}
                className={`absolute flex flex-col rounded-t-[4px] border overflow-hidden shadow-2xl ${
                  isFocused
                    ? darkMode
                      ? "border-[#1b1f27] ring-1 ring-white/10"
                      : "border-[#7d7d7d] shadow-[0_10px_28px_rgba(0,0,0,0.35)]"
                    : darkMode
                    ? "border-[#1b1f27] opacity-95"
                    : "border-[#a5a5a5] opacity-95"
                }`}
              >
                {/* XFWM4 Titlebar */}
                <div
                  onPointerDown={(e) => onTitlePointerDown(win, e)}
                  onPointerMove={onTitlePointerMove}
                  onPointerUp={finishDrag}
                  onPointerCancel={finishDrag}
                  onDoubleClick={() => sendEvent("wm.maximize", { winId: win.id })}
                  className={`h-7 shrink-0 px-2 flex items-center gap-2 border-b cursor-grab active:cursor-grabbing select-none ${
                    isFocused ? activeBarCls : inactiveBarCls
                  }`}
                >
                  <div className="flex items-center gap-1 shrink-0">
                    {getAppMiniIcon(win.appId, "w-3.5 h-3.5")}
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        sendEvent("wm.shade", { winId: win.id });
                      }}
                      className="p-0.5 rounded hover:bg-black/15 cursor-pointer"
                      title="Shade / Unshade"
                    >
                      {win.shaded ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
                    </button>
                  </div>

                  <div
                    className={`flex-1 truncate text-xs font-semibold ${
                      xfconf.xfwm4.titleAlignment === "center" ? "text-center" : "text-left"
                    }`}
                  >
                    {win.title}
                  </div>

                  {/* Classic Square XFWM4 Window Buttons */}
                  <div
                    className="flex items-center gap-0.5 shrink-0"
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        sendEvent("wm.minimize", { winId: win.id });
                      }}
                      className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-black/15 cursor-pointer"
                      title="Minimize"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        sendEvent("wm.maximize", { winId: win.id });
                      }}
                      className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-black/15 cursor-pointer"
                      title={isMaximized ? "Restore" : "Maximize"}
                    >
                      {isMaximized ? <Minimize2 className="w-3 h-3" /> : <Square className="w-2.5 h-2.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        sendEvent("wm.close", { winId: win.id });
                      }}
                      className="w-5 h-5 rounded-[2px] flex items-center justify-center hover:bg-red-500 hover:text-white cursor-pointer"
                      title="Close"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Window Content */}
                {!win.shaded && (
                  <div className="flex-1 min-h-0 relative overflow-hidden">
                    <XfceAppWindowBody
                      win={{ ...win, focused: isFocused }}
                      state={state}
                      sendEvent={sendEvent}
                      darkMode={darkMode}
                    />
                  </div>
                )}

                {/* Left, Right, Bottom & Corner Resize Handles */}
                {!isMaximized && !win.shaded && (
                  <>
                    <div
                      onPointerDown={(e) => onResizePointerDown(win, { left: true }, e)}
                      onPointerMove={onResizePointerMove}
                      onPointerUp={finishResize}
                      onPointerCancel={finishResize}
                      className="absolute left-0 top-7 bottom-2 w-1.5 cursor-ew-resize z-10"
                    />
                    <div
                      onPointerDown={(e) => onResizePointerDown(win, { right: true }, e)}
                      onPointerMove={onResizePointerMove}
                      onPointerUp={finishResize}
                      onPointerCancel={finishResize}
                      className="absolute right-0 top-7 bottom-2 w-1.5 cursor-ew-resize z-10"
                    />
                    <div
                      onPointerDown={(e) => onResizePointerDown(win, { bottom: true }, e)}
                      onPointerMove={onResizePointerMove}
                      onPointerUp={finishResize}
                      onPointerCancel={finishResize}
                      className="absolute left-2 right-3 bottom-0 h-1.5 cursor-ns-resize z-10"
                    />
                    <div
                      onPointerDown={(e) => onResizePointerDown(win, { right: true, bottom: true }, e)}
                      onPointerMove={onResizePointerMove}
                      onPointerUp={finishResize}
                      onPointerCancel={finishResize}
                      className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize z-20"
                      title="Resize window"
                    />
                  </>
                )}
              </div>
            );
          })}

        {/* Desktop Right-Click Context Menu */}
        {contextMenu && (
          <div
            ref={contextMenuRef}
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            className={`absolute z-50 w-52 rounded border shadow-xl py-1 text-xs ${
              darkMode ? "bg-[#242830] border-[#3b4250] text-slate-100" : "bg-[#f6f6f6] border-[#bcbcbc] text-slate-900"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                sendEvent("app.launch", { exec: "xfce4-terminal", args: [`/home/${state.user}/Desktop`] });
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#3584e4] hover:text-white cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Open Terminal Here</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                setDesktopModal("mkdir");
                setModalInput("New Folder");
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#3584e4] hover:text-white cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Create Folder...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                setDesktopModal("touch");
                setModalInput("notes.txt");
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#3584e4] hover:text-white cursor-pointer"
            >
              <FilePlus className="w-3.5 h-3.5" />
              <span>Create Document...</span>
            </button>
            <div className="my-1 border-t border-current/15" />
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                sendEvent("app.launch", { exec: "xfdesktop-settings" });
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#3584e4] hover:text-white cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Desktop Settings...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                sendEvent("app.launch", { exec: "shelly" });
              }}
              className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#3584e4] hover:text-white cursor-pointer"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Open Shelly Store</span>
            </button>
          </div>
        )}

        {/* Create Folder / File Prompt */}
        {desktopModal && (
          <div className="absolute inset-0 z-50 bg-black/45 flex items-center justify-center p-4" onClick={(e) => e.stopPropagation()}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (modalInput.trim()) {
                  sendEvent(desktopModal === "mkdir" ? "desktop.mkdir" : "desktop.touch", { name: modalInput.trim() });
                }
                setDesktopModal(null);
              }}
              className={`w-80 rounded border p-4 space-y-3 shadow-2xl text-xs ${
                darkMode ? "bg-[#242830] border-[#3b4250] text-slate-100" : "bg-white border-[#bcbcbc] text-slate-900"
              }`}
            >
              <div className="font-semibold text-sm">
                {desktopModal === "mkdir" ? "Create Desktop Folder" : "Create Empty Desktop Document"}
              </div>
              <input
                autoFocus
                type="text"
                value={modalInput}
                onChange={(e) => setModalInput(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-current/25 bg-transparent outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDesktopModal(null)}
                  className="px-3 py-1 rounded border border-current/25 cursor-pointer"
                >
                  Cancel
                </button>
                <button type="submit" className="px-3 py-1 rounded bg-[#3584e4] text-white cursor-pointer">
                  Create
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Alt+Tab Window Switcher Overlay */}
        {altTabActive && activeWindows.length > 0 && (
          <div className="absolute inset-0 z-50 flex items-center justify-center pointer-events-none">
            <div className="px-4 py-3 rounded-lg bg-[#1d2128]/95 border border-slate-600 text-slate-100 shadow-2xl flex items-center gap-3">
              {activeWindows.map((win) => (
                <div
                  key={win.id}
                  className={`px-3 py-2 rounded flex flex-col items-center gap-1 max-w-[130px] ${
                    win.focused ? "bg-[#3584e4] text-white" : "opacity-75"
                  }`}
                >
                  {getAppMiniIcon(win.appId, "w-6 h-6")}
                  <span className="text-[11px] truncate w-full text-center">{win.title}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* xfce4-session-logout Dialog                                        */}
      {/* ------------------------------------------------------------------ */}
      {state.logoutPrompt && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div
            className={`w-full max-w-sm rounded-md border p-5 shadow-2xl space-y-4 text-xs ${
              darkMode ? "bg-[#242830] border-[#3c4352] text-slate-100" : "bg-[#f6f6f6] border-[#b8b8b8] text-slate-900"
            }`}
          >
            <div className="text-sm font-semibold">Log out {state.user}</div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => sendEvent("session.logout", { action: "logout" })}
                className="p-3 rounded border border-current/20 hover:bg-[#3584e4] hover:text-white flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-5 h-5" />
                <span>Log Out</span>
              </button>
              <button
                type="button"
                onClick={() => sendEvent("session.logout", { action: "reboot" })}
                className="p-3 rounded border border-current/20 hover:bg-[#3584e4] hover:text-white flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-5 h-5" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                onClick={() => sendEvent("session.logout", { action: "shutdown" })}
                className="p-3 rounded border border-current/20 hover:bg-red-500 hover:text-white flex flex-col items-center gap-1.5 cursor-pointer"
              >
                <Power className="w-5 h-5" />
                <span>Shut Down</span>
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => sendEvent("session.cancelLogout")}
                className="px-3.5 py-1.5 rounded border border-current/25 hover:bg-current/10 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
