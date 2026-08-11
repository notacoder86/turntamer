import { useState, useRef, useCallback, useMemo, useEffect } from "react";

// ── Firebase Config ──
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyATMnPi55kLtF8mngGxHiEVOKtWVCw6zSk",
  authDomain: "turntamer.firebaseapp.com",
  databaseURL: "https://turntamer-default-rtdb.firebaseio.com",
  projectId: "turntamer",
  storageBucket: "turntamer.firebasestorage.app",
  messagingSenderId: "366869892535",
  appId: "1:366869892535:web:e0c481cff48ec40b23ec32",
};

// Owner's Google account UID — set this after first login (check console log)
const OWNER_UID = "7efT1SBx4RfEppVzBHqFmMyoWo13";

// ── Dual-mode storage: Firebase in production, window.storage in artifact sandbox ──
let _fb = null; // lazily initialized Firebase references

async function initFirebase() {
  if (_fb) return _fb;
  try {
    const appMod = await import("firebase/app");
    const authMod = await import("firebase/auth");
    const dbMod = await import("firebase/database");
    const app = appMod.initializeApp(FIREBASE_CONFIG);
    const auth = authMod.getAuth(app);
    const db = dbMod.getDatabase(app);
    const provider = new authMod.GoogleAuthProvider();
    _fb = { auth, db, provider, authMod, dbMod };
    return _fb;
  } catch (e) {
    console.log("Firebase not available, using local storage fallback");
    return null;
  }
}

// Unified storage adapter — picks Firebase or window.storage automatically
const appStorage = {
  async get(key) {
    if (_fb) {
      try {
        const { dbMod, db } = _fb;
        const snapshot = await dbMod.get(dbMod.ref(db, `turntamer/${key}`));
        if (snapshot.exists()) return { value: snapshot.val() };
        return null;
      } catch (e) { console.error("Firebase read error:", e); return null; }
    }
    if (typeof window !== "undefined" && window.storage) return window.storage.get(key);
    return null;
  },
  async set(key, value) {
    if (_fb) {
      try {
        await _fb.dbMod.set(_fb.dbMod.ref(_fb.db, `turntamer/${key}`), value);
        return { key, value };
      } catch (e) { console.error("Firebase write error:", e); return null; }
    }
    if (typeof window !== "undefined" && window.storage) return window.storage.set(key, value);
    return null;
  },
};

// ── Constants ──
const CURRENT_YEAR = new Date().getFullYear();
const BASE_DAY_W = 46;
const ROW_H = 28;
const LEFT_W = 310;
const RIGHT_W = 260;
const WEEK_HEADER_H = 22;
const DAY_HEADER_H = 26;
const HEADER_H = WEEK_HEADER_H + DAY_HEADER_H;
const GROUP_BAR_COLOR = "#5B9BD5";

// ── Helpers ──
const D = (y, m, d) => new Date(y, m - 1, d);
const addD = (dt, n) => { const r = new Date(dt); r.setDate(r.getDate() + n); return r; };
const diffD = (a, b) => Math.round((b - a) / 864e5);
const dayAbbr = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monAbbr = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monFull = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const fmtDate = (dt) => `${dt.getMonth()+1}/${dt.getDate()}/${dt.getFullYear()}`;
const escapeHtml = (s) => String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const sameDay = (a, b) => a && b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const getSunday = (dt) => {
  const d = new Date(dt);
  d.setDate(d.getDate() - d.getDay());
  return d;
};

// Flexible date parser — handles many formats, infers year if missing
const MON_MAP = {};
["january","february","march","april","may","june","july","august","september","october","november","december"].forEach((m, i) => { MON_MAP[m] = i; MON_MAP[m.slice(0,3)] = i; });

function parseFlexDate(str) {
  if (!str) return null;
  const s = str.trim();
  if (!s) return null;

  // ISO: 2026-06-16
  let m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (m) return resolveYear(parseInt(m[1]), parseInt(m[2]) - 1, parseInt(m[3]));

  // US numeric: 6/16/2026, 06-16-2026, 6/16/26, 6/16
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
  if (m) {
    const mon = parseInt(m[1]) - 1, day = parseInt(m[2]);
    let yr = m[3] ? parseInt(m[3]) : null;
    if (yr !== null && yr < 100) yr += 2000;
    return resolveYear(yr, mon, day);
  }

  // Named month: "June 16, 2026", "Jun 16 2026", "Jun 16", "16 June 2026", "16 Jun"
  m = s.match(/^([a-zA-Z]+)\s+(\d{1,2})(?:\s*,?\s*(\d{2,4}))?$/);
  if (m) {
    const mon = MON_MAP[m[1].toLowerCase()];
    if (mon !== undefined) {
      let yr = m[3] ? parseInt(m[3]) : null;
      if (yr !== null && yr < 100) yr += 2000;
      return resolveYear(yr, mon, parseInt(m[2]));
    }
  }
  // "16 June 2026", "16 Jun"
  m = s.match(/^(\d{1,2})\s+([a-zA-Z]+)(?:\s*,?\s*(\d{2,4}))?$/);
  if (m) {
    const mon = MON_MAP[m[2].toLowerCase()];
    if (mon !== undefined) {
      let yr = m[3] ? parseInt(m[3]) : null;
      if (yr !== null && yr < 100) yr += 2000;
      return resolveYear(yr, mon, parseInt(m[1]));
    }
  }

  // Excel default: "19-Jul", "1-Aug", "19-Jul-2026", "1-Aug-26"
  m = s.match(/^(\d{1,2})-([a-zA-Z]+)(?:-(\d{2,4}))?$/);
  if (m) {
    const mon = MON_MAP[m[2].toLowerCase()];
    if (mon !== undefined) {
      let yr = m[3] ? parseInt(m[3]) : null;
      if (yr !== null && yr < 100) yr += 2000;
      return resolveYear(yr, mon, parseInt(m[1]));
    }
  }

  return null;
}

function resolveYear(yr, mon, day) {
  if (yr !== null && yr !== undefined) return new Date(yr, mon, day);
  // No year: pick next upcoming occurrence
  const now = new Date();
  const thisYear = new Date(now.getFullYear(), mon, day);
  if (thisYear >= addD(now, -30)) return thisYear; // allow up to 30 days in the past
  return new Date(now.getFullYear() + 1, mon, day);
}

// Given a start date, number of working days, and array of working day indices (0=Sun..6=Sat),
// compute the calendar span (number of calendar days the bar covers). Skips holidays.
const dateKey = (dt) => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;

function calendarSpan(startDate, workDays, resourceDays, holidays) {
  if (workDays <= 0 || !resourceDays || resourceDays.length === 0) return workDays;
  const holSet = new Set((holidays || []).map(h => dateKey(h)));
  let count = 0, cal = 0;
  const d = new Date(startDate);
  while (count < workDays) {
    if (resourceDays.includes(d.getDay()) && !holSet.has(dateKey(d))) count++;
    if (count < workDays) { d.setDate(d.getDate() + 1); cal++; }
  }
  return cal + 1;
}

// ── Resources ──
// ── Resource Definitions ──
// Each resource is a person, crew, or company that performs tasks during a turnover.
// These defaults are used on first launch only. After that, the full resource list
// (including any renames, reorders, and property edits) is saved to and loaded from
// storage directly. Editing this list only affects new/fresh installs.
//
// To add a new resource for an existing install: add it here AND clear saved data,
// or add it via a future "add resource" UI feature.
// To modify the task template: also update handleImport() below.
//
// Fields:
//   name       — unique identifier, also displayed in UI (string)
//   color      — hex bar color (string)
//   text       — label text color, "#000" or "#fff" based on color brightness (string)
//   workDays   — days of week this resource works, 0=Sun..6=Sat (number[])
//   schedMode  — "none" | "auto" | "manual" — scheduling rule applied to all tasks (string)
//   holidays   — specific dates this resource doesn't work (Date[])
//   milestone  — if true, renders as diamond with zero duration (boolean, optional)
//   defaultTaskName — default baseName for new tasks created with this resource (string, optional)
const INITIAL_RESOURCES = [
  { name: "Start of turn",       color: "#888888", text: "#fff", workDays: [0,1,2,3,4,5,6], schedMode: "manual", holidays: [], milestone: true, defaultTaskName: "Vacant" },
  { name: "Ross/Sarah",          color: "#E48FB5", text: "#000", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], defaultTaskName: "Walk/send notes" },
  { name: "Preston Daggett",     color: "#E8907A", text: "#000", workDays: [1,2,3,4,5,6], schedMode: "none", holidays: [], defaultTaskName: "Repairs" },
  { name: "Proline maintenance", color: "#7BA3D4", text: "#000", workDays: [1,2,3,4], schedMode: "none", holidays: [], defaultTaskName: "Repairs" },
  { name: "TPM maintenance",     color: "#D97AB5", text: "#000", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], defaultTaskName: "Follow-up repairs" },
  { name: "Proline painting",    color: "#81B7FD", text: "#000", workDays: [1,2,3,4], schedMode: "none", holidays: [], defaultTaskName: "Paint" },
  { name: "Flexible",            color: "#CCCCCC", text: "#000", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], defaultTaskName: "Flex day" },
  { name: "Merry Maids",         color: "#F0C75E", text: "#000", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], defaultTaskName: "Clean" },
  { name: "TPM cleaning",        color: "#D9A0CA", text: "#000", workDays: [1,2,3,4,5,6], schedMode: "none", holidays: [], defaultTaskName: "Follow-up clean" },
  { name: "Diamond Clean",       color: "#9F7BB8", text: "#fff", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], defaultTaskName: "Clean carpets" },
  { name: "End of turn",         color: "#E06060", text: "#fff", workDays: [0,1,2,3,4,5,6], schedMode: "manual", holidays: [], defaultTaskName: "Lease start" },
];

// ── Task Template ──
// Defines the sequence of tasks created for each new turnover group (Import / Add Turn).
// Each entry references a resource by name — it must match a name in the resources list.
// The task name comes from the resource's `defaultTaskName` property, NOT from the template.
// Resource renames automatically cascade into this template.
//
// Fields:
//   resource   — name of the resource that performs this task (string)
//   dur        — default duration in working days (number)
//   scheduling — "auto" or "manual"; first and last tasks should be "manual" (string)
//   condition  — if set, task is only included when this import field is truthy (string, optional)
//                currently only "hasCarpet" is used
//   useEndDate — if true, task start is set to the lease-start date instead of start-of-turn (boolean, optional)
const DEFAULT_TASK_TEMPLATE = [
  { resource: "Start of turn",       dur: 1, scheduling: "manual" },
  { resource: "Ross/Sarah",          dur: 1, scheduling: "auto" },
  { resource: "Proline maintenance", dur: 1, scheduling: "auto" },
  { resource: "TPM maintenance",     dur: 1, scheduling: "auto" },
  { resource: "Proline painting",    dur: 1, scheduling: "auto" },
  { resource: "Flexible",            dur: 1, scheduling: "auto" },
  { resource: "Merry Maids",         dur: 1, scheduling: "auto" },
  { resource: "TPM cleaning",        dur: 1, scheduling: "auto" },
  { resource: "Diamond Clean",       dur: 1, scheduling: "auto", autoMode: "alap", condition: "hasCarpet" },
  { resource: "End of turn",         dur: 1, scheduling: "manual", useEndDate: true },
];

// Derive task display name from baseName + group abbreviation
const taskName = (task, group) => `${task.baseName}: ${group.abbrev}`;

// Derive display name from group properties
const groupName = (g) => {
  const yr = g.tenancyYears > 1 ? ` ${g.tenancyYears}yr` : "";
  return `${g.address} (${g.beds}/${g.baths})${yr}`;
};

// ── Group Bar SVG ──
function GroupBar({ x, w, rowY, label, onClick }) {
  const barThick = 20, tabW = 7, tabH = 6;
  const topY = rowY + 3, botY = topY + barThick;
  const barPath = `M ${x} ${topY} L ${x+w} ${topY} L ${x+w} ${botY} L ${x} ${botY} Z`;
  const leftTab = `M ${x} ${botY} L ${x+tabW} ${botY} L ${x} ${botY+tabH} Z`;
  const rightTab = `M ${x+w-tabW} ${botY} L ${x+w} ${botY} L ${x+w} ${botY+tabH} Z`;
  return (
    <svg style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", zIndex: 2, overflow: "visible", pointerEvents: "none" }}>
      <path d={`${barPath} ${leftTab} ${rightTab}`} fill={GROUP_BAR_COLOR} opacity={0.75}
        style={{ cursor: onClick ? "pointer" : "default", pointerEvents: onClick ? "auto" : "none" }}
        onClick={onClick} />
      <text x={x+tabW+4} y={topY+barThick/2+1} fill="#fff" fontSize={11} fontWeight={600} dominantBaseline="middle" style={{ pointerEvents: "none" }}>{label}</text>
    </svg>
  );
}

// ── Task Bar ──
function TaskBar({ x, w, y, h, color, isAuto, isHovered, isSelected, onHoverChange, onDragStart, onResizeStart, onClick, startDate, calSpan, resourceWorkDays, resourceHolidays, dayW }) {
  const radius = isAuto ? 4 : 0;
  const neckInset = h * 0.4; // how much to narrow on each side

  // Build the bar shape path with wasp waist on non-working days
  const barPath = useMemo(() => {
    if (!startDate || !resourceWorkDays || resourceWorkDays.length === 0 || calSpan <= 0) return null;

    const holSet = new Set((resourceHolidays || []).map(h => dateKey(h)));
    const isWorking = (dayIdx) => {
      const dt = addD(startDate, dayIdx);
      return resourceWorkDays.includes(dt.getDay()) && !holSet.has(dateKey(dt));
    };

    const taper = 2; // pixels for transition
    const topPts = []; // top edge left→right
    const botPts = []; // bottom edge left→right (will reverse)

    for (let i = 0; i < calSpan; i++) {
      const working = isWorking(i);
      const lx = i * dayW;
      const rx = (i + 1) * dayW;
      const tY = working ? 0 : neckInset;
      const bY = working ? h : h - neckInset;

      if (i === 0) {
        topPts.push([lx, tY]);
        botPts.push([lx, bY]);
      } else {
        const prevWorking = isWorking(i - 1);
        if (prevWorking !== working) {
          // Add taper
          const prevTY = prevWorking ? 0 : neckInset;
          const prevBY = prevWorking ? h : h - neckInset;
          topPts.push([lx - taper, prevTY], [lx + taper, tY]);
          botPts.push([lx - taper, prevBY], [lx + taper, bY]);
        }
      }
      topPts.push([rx, tY]);
      botPts.push([rx, bY]);
    }

    const allPts = [...topPts, ...botPts.reverse()];
    return allPts.map((p, i) => `${i === 0 ? "M" : "L"} ${p[0]} ${p[1]}`).join(" ") + " Z";
  }, [startDate, calSpan, resourceWorkDays, resourceHolidays, h, neckInset, dayW]);

  return (
    <div
      style={{ position: "absolute", left: x, top: y, width: w, height: h, zIndex: 3, cursor: "grab",
        borderRadius: radius, overflow: "hidden" }}
      onMouseEnter={() => onHoverChange(true)}
      onMouseLeave={() => onHoverChange(false)}
      onMouseDown={onDragStart}
      onClick={onClick}
    >
      {barPath ? (
        <svg width={w} height={h}>
          <path d={barPath} fill={color}
            stroke={isSelected ? "#2060c0" : "rgba(0,0,0,0.1)"}
            strokeWidth={isSelected ? 2 : 1}
          />
        </svg>
      ) : (
        <div style={{
          width: "100%", height: "100%",
          background: color,
          border: isSelected ? "2px solid #2060c0" : "1px solid rgba(0,0,0,0.1)",
          boxSizing: "border-box",
        }} />
      )}
      {isHovered && (
        <div
          style={{
            position: "absolute", right: -1, top: 0, width: 6, height: h,
            cursor: "ew-resize", borderRadius: `0 ${radius}px ${radius}px 0`,
            background: "rgba(0,0,0,0.18)", zIndex: 4,
          }}
          onMouseDown={(e) => { e.stopPropagation(); onResizeStart(e); }}
        />
      )}
    </div>
  );
}

// ── Mini Calendar ──
function MiniCalendar({ value, onChange }) {
  const [viewMonth, setViewMonth] = useState(value ? new Date(value.getFullYear(), value.getMonth(), 1) : new Date(CURRENT_YEAR, 5, 1));
  const year = viewMonth.getFullYear(), month = viewMonth.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const prev = () => setViewMonth(new Date(year, month - 1, 1));
  const next = () => setViewMonth(new Date(year, month + 1, 1));

  const s = {
    wrap: { border: "1px solid #ddd", borderRadius: 4, background: "#fff", padding: 6, marginTop: 4, width: "100%" },
    nav: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 },
    btn: { background: "none", border: "none", cursor: "pointer", fontSize: 14, color: "#555", padding: "2px 6px" },
    label: { fontSize: 12, fontWeight: 600, color: "#444" },
    grid: { display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 1 },
    hdr: { fontSize: 9, textAlign: "center", color: "#999", padding: 2 },
    cell: (d) => ({
      fontSize: 11, textAlign: "center", padding: "3px 0", cursor: d ? "pointer" : "default",
      borderRadius: 3,
      background: d && value && sameDay(new Date(year, month, d), value) ? "#2060c0" : "transparent",
      color: d && value && sameDay(new Date(year, month, d), value) ? "#fff" : d ? "#333" : "transparent",
    }),
  };

  return (
    <div style={s.wrap}>
      <div style={s.nav}>
        <button style={s.btn} onClick={prev}>◀</button>
        <span style={s.label}>{monFull[month]} {year}</span>
        <button style={s.btn} onClick={next}>▶</button>
      </div>
      <div style={s.grid}>
        {["S","M","T","W","T","F","S"].map((h,i) => <div key={i} style={s.hdr}>{h}</div>)}
        {cells.map((d, i) => (
          <div key={i} style={s.cell(d)}
            onClick={() => d && onChange(new Date(year, month, d))}>
            {d || ""}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Sidebar ──
function Sidebar({ task, group, gi, ti, onUpdate, onExpandAll, onCollapseAll, resources, getResource }) {
  if (!task) {
    return (
      <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", display: "flex", flexDirection: "column", alignItems: "center", padding: 20, gap: 8 }}>
        <span style={{ color: "#aaa", fontSize: 12, textAlign: "center", marginBottom: 12 }}>Select a task to view its properties</span>
      </div>
    );
  }

  const resource = getResource(task.resource);
  const span = task.resource ? calendarSpan(task.start, task.dur, resource.workDays, resource.holidays) : task.dur;
  const endDate = addD(task.start, Math.max(span - 1, 0));

  const field = (label, content) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 10, fontWeight: 600, color: "#888", textTransform: "uppercase", marginBottom: 3 }}>{label}</div>
      {content}
    </div>
  );

  const toggle = (options, value, onChange) => (
    <div style={{ display: "flex", borderRadius: 4, overflow: "hidden", border: "1px solid #ccc" }}>
      {options.map(opt => {
        const dis = opt.disabled;
        return (
          <div key={opt.value} onClick={() => !dis && onChange(opt.value)} style={{
            flex: 1, padding: "5px 8px", fontSize: 11, textAlign: "center",
            cursor: dis ? "not-allowed" : "pointer",
            background: dis ? "#eee" : value === opt.value ? "#2060c0" : "#fff",
            color: dis ? "#bbb" : value === opt.value ? "#fff" : "#555",
            fontWeight: value === opt.value && !dis ? 600 : 400,
          }}>
            {opt.label}
          </div>
        );
      })}
    </div>
  );

  const workDayLabels = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

  return (
    <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", overflowY: "auto", fontSize: 12 }}>
      <div style={{ padding: 12 }}>
        {/* Title — editable baseName */}
        <div style={{ marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid #ddd" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
            <input
              value={task.baseName}
              onChange={(e) => onUpdate(gi, ti, { baseName: e.target.value })}
              style={{ fontWeight: 700, fontSize: 13, color: "#333", border: "1px solid transparent", borderRadius: 3, padding: "1px 4px", background: "transparent", outline: "none", minWidth: 0, flex: "0 1 auto", width: `${Math.max(3, task.baseName.length)}ch` }}
              onFocus={(e) => { e.target.style.borderColor = "#ccc"; e.target.style.background = "#fff"; }}
              onBlur={(e) => { e.target.style.borderColor = "transparent"; e.target.style.background = "transparent"; }}
            />
            {group && <span style={{ fontWeight: 700, fontSize: 13, color: "#333", flexShrink: 0 }}>: {group.abbrev}</span>}
          </div>
        </div>

        {/* Scheduling mode */}
        {field("Scheduling", toggle(
          [{ label: "Manual", value: "manual" }, { label: "Auto", value: "auto" }],
          task.scheduling,
          (v) => onUpdate(gi, ti, { scheduling: v })
        ))}

        {/* Auto sub-mode */}
        {task.scheduling === "auto" && (() => {
          const nextTask = group && group.tasks[ti + 1];
          const alapAllowed = nextTask && nextTask.scheduling === "manual";
          return field("Auto Mode", toggle(
            [{ label: "ASAP", value: "asap" }, { label: "ALAP", value: "alap", disabled: !alapAllowed }],
            task.autoMode || "asap",
            (v) => onUpdate(gi, ti, { autoMode: v })
          ));
        })()}

        {/* Start date */}
        {task.scheduling === "manual" && field("Start Date",
          <MiniCalendar value={task.start} onChange={(d) => onUpdate(gi, ti, { start: d })} />
        )}

        {/* Date display */}
        {field("Dates", (
          <div style={{ fontSize: 11, color: "#555" }}>
            <div>Start: {fmtDate(task.start)}</div>
            <div>End: {fmtDate(endDate)}</div>
            <div style={{ color: "#999", marginTop: 2 }}>{span} calendar day{span !== 1 ? "s" : ""}</div>
          </div>
        ))}

        {/* Duration */}
        {!resource.milestone && field("Duration (working days)", (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button style={{ width: 28, height: 28, border: "1px solid #ccc", borderRadius: 4, background: "#fff", cursor: "pointer", fontSize: 14 }}
              onClick={() => task.dur > 1 && onUpdate(gi, ti, { dur: task.dur - 1 })}>−</button>
            <span style={{ fontSize: 14, fontWeight: 600, minWidth: 20, textAlign: "center" }}>{task.dur}</span>
            <button style={{ width: 28, height: 28, border: "1px solid #ccc", borderRadius: 4, background: "#fff", cursor: "pointer", fontSize: 14 }}
              onClick={() => onUpdate(gi, ti, { dur: task.dur + 1 })}>+</button>
          </div>
        ))}

        {/* Resource */}
        {!resource.milestone && field("Resource", (
          <div>
            <select style={{
              width: "100%", padding: "5px 6px", fontSize: 11, border: "1px solid #ccc",
              borderRadius: 4, background: "#fff", color: "#333",
            }} value={task.resource || ""} onChange={(e) => onUpdate(gi, ti, { resource: e.target.value })}>
              {resources.map(v => (
                <option key={v.name} value={v.name}>{v.name}</option>
              ))}
            </select>
            {/* Show resource color swatch and work days */}
            <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 6 }}>
              <div style={{ width: 14, height: 14, borderRadius: 3, background: resource.color, border: "1px solid rgba(0,0,0,0.1)" }} />
              <span style={{ fontSize: 10, color: "#888" }}>
                {resource.workDays.map(d => workDayLabels[d]).join(", ")}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Year Calendar (for holidays) ──
function YearCalendar({ holidays, onChange }) {
  const [year, setYear] = useState(CURRENT_YEAR);
  const holSet = new Set(holidays.map(h => dateKey(h)));
  const mAbbr = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const dAbbr = ["S","M","T","W","T","F","S"];

  const toggleDate = (dt) => {
    const key = dateKey(dt);
    if (holSet.has(key)) {
      onChange(holidays.filter(h => dateKey(h) !== key));
    } else {
      onChange([...holidays, dt]);
    }
  };

  const renderMonth = (monthIdx) => {
    const firstDay = new Date(year, monthIdx, 1).getDay();
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);

    return (
      <div key={monthIdx} style={{ marginBottom: 8 }}>
        <div style={{ fontSize: 10, fontWeight: 600, color: "#555", marginBottom: 2, textAlign: "center" }}>
          {mAbbr[monthIdx]}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 0 }}>
          {dAbbr.map((d, i) => (
            <div key={`h-${i}`} style={{ fontSize: 7, textAlign: "center", color: "#bbb", padding: "1px 0" }}>{d}</div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div key={`e-${i}`} />;
            const dt = new Date(year, monthIdx, d);
            const isHol = holSet.has(dateKey(dt));
            return (
              <div key={`d-${i}`} onClick={() => toggleDate(dt)} style={{
                fontSize: 7, textAlign: "center", padding: "2px 0",
                cursor: "pointer", borderRadius: 2,
                background: isHol ? "#e06060" : "transparent",
                color: isHol ? "#fff" : "#555",
                fontWeight: isHol ? 600 : 400,
              }}>
                {d}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const holCount = holidays.filter(h => h.getFullYear() === year).length;

  return (
    <div style={{ border: "1px solid #ddd", borderRadius: 4, background: "#fff", padding: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <button onClick={() => setYear(y => y - 1)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "#555", padding: "2px 4px" }}>◀</button>
        <span style={{ fontSize: 11, fontWeight: 600, color: "#444" }}>{year}</span>
        <button onClick={() => setYear(y => y + 1)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "#555", padding: "2px 4px" }}>▶</button>
      </div>
      <div style={{ fontSize: 9, color: "#888", textAlign: "center", marginBottom: 4 }}>
        Click dates to toggle holidays ({holCount} set)
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
        {Array.from({ length: 12 }, (_, i) => renderMonth(i))}
      </div>
    </div>
  );
}

// ── Resource Sidebar ──
function ResourceSidebar({ resource, onUpdate, onRename, onAdd, onExpandAll, onCollapseAll, onApplyRule }) {
  const [pendingRule, setPendingRule] = useState(null);

  if (!resource) {
    const btnStyle = { width: "100%", padding: "7px 0", fontSize: 11, fontWeight: 500, border: "1px solid #ccc", borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555" };
    return (
      <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", display: "flex", flexDirection: "column", alignItems: "center", padding: 20, gap: 8 }}>
        <span style={{ color: "#aaa", fontSize: 12, textAlign: "center", marginBottom: 12 }}>Select a resource to edit its properties</span>
        <button style={btnStyle} onClick={onAdd}>+ Add Resource</button>
      </div>
    );
  }

  const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const field = (label, content) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 10, fontWeight: 600, color: "#888", textTransform: "uppercase", marginBottom: 3 }}>{label}</div>
      {content}
    </div>
  );

  const toggleDay = (dayIdx) => {
    const wd = [...resource.workDays];
    const idx = wd.indexOf(dayIdx);
    if (idx >= 0) wd.splice(idx, 1);
    else wd.push(dayIdx);
    wd.sort();
    onUpdate(resource.name, { workDays: wd });
  };

  // Determine text color from background brightness
  const textForColor = (hex) => {
    const r = parseInt(hex.slice(1,3), 16), g = parseInt(hex.slice(3,5), 16), b = parseInt(hex.slice(5,7), 16);
    return (r * 0.299 + g * 0.587 + b * 0.114) > 150 ? "#000" : "#fff";
  };

  return (
    <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", overflowY: "auto", fontSize: 12 }}>
      <div style={{ padding: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 13, color: "#333", marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid #ddd", display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ width: 14, height: 14, borderRadius: 3, background: resource.color, border: "1px solid rgba(0,0,0,0.1)" }} />
          <input
            key={resource.name}
            defaultValue={resource.name}
            onBlur={(e) => { e.target.style.borderColor = "transparent"; e.target.style.background = "transparent"; const v = e.target.value.trim(); if (v && v !== resource.name) onRename(resource.name, v); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") { e.target.value = resource.name; e.target.blur(); } }}
            style={{ fontWeight: 700, fontSize: 13, color: "#333", border: "1px solid transparent", borderRadius: 3, padding: "1px 4px", background: "transparent", outline: "none", minWidth: 0, flex: 1 }}
            onFocus={(e) => { e.target.style.borderColor = "#ccc"; e.target.style.background = "#fff"; }}
          />
        </div>

        {/* Default Task Name */}
        {field("Default Task Name", (
          <div>
            <input
              style={{ width: "100%", padding: "5px 6px", fontSize: 12, border: "1px solid #ccc", borderRadius: 4, background: "#fff", color: "#333", boxSizing: "border-box" }}
              value={resource.defaultTaskName || ""}
              onChange={(e) => onUpdate(resource.name, { defaultTaskName: e.target.value })}
            />
            <div style={{ fontSize: 9, color: "#999", marginTop: 3 }}>
              Name given to new tasks created with this resource
            </div>
          </div>
        ))}

        {/* Color */}
        {field("Color", (
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input type="color" value={resource.color}
              onChange={(e) => onUpdate(resource.name, { color: e.target.value, text: textForColor(e.target.value) })}
              style={{ width: 32, height: 28, border: "1px solid #ccc", borderRadius: 4, padding: 0, cursor: "pointer" }}
            />
            <span style={{ fontSize: 11, color: "#888" }}>{resource.color}</span>
          </div>
        ))}

        {/* Scheduling Rule */}
        {field("Scheduling Rule", (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {[{ value: "none", label: "No Rule" }, { value: "auto", label: "Always Auto" }, { value: "manual", label: "Always Manual" }].map(opt => (
              <label key={opt.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, cursor: "pointer", color: "#444" }}>
                <input type="radio" name={`sched-${resource.name}`} checked={resource.schedMode === opt.value}
                  onChange={() => {
                    if (opt.value === "none") {
                      onUpdate(resource.name, { schedMode: "none" });
                    } else {
                      setPendingRule(opt.value);
                    }
                  }} />
                {opt.label}
              </label>
            ))}
          </div>
        ))}

        {/* Confirmation dialog */}
        {pendingRule && (
          <div style={{ margin: "8px 0", padding: 10, border: "1px solid #e0a040", borderRadius: 4, background: "#fef8e8" }}>
            <div style={{ fontSize: 11, color: "#785010", marginBottom: 8, lineHeight: 1.4 }}>
              This will set all tasks currently assigned to <strong>{resource.name}</strong> to <strong>{pendingRule === "auto" ? "auto" : "manual"}</strong> scheduling and may reschedule them.
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button onClick={() => {
                onApplyRule(resource.name, pendingRule);
                onUpdate(resource.name, { schedMode: pendingRule });
                setPendingRule(null);
              }} style={{ flex: 1, padding: "5px 0", fontSize: 11, fontWeight: 600, border: "1px solid #c09030", borderRadius: 4, background: "#f0d870", cursor: "pointer", color: "#5a3e00" }}>
                Confirm
              </button>
              <button onClick={() => setPendingRule(null)} style={{ flex: 1, padding: "5px 0", fontSize: 11, border: "1px solid #ccc", borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555" }}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Working days */}
        {field("Working Days", (
          <div style={{ display: "flex", gap: 2 }}>
            {dayLabels.map((label, i) => {
              const active = resource.workDays.includes(i);
              return (
                <div key={i} onClick={() => toggleDay(i)} style={{
                  width: 30, height: 28, display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 10, fontWeight: active ? 600 : 400, cursor: "pointer",
                  borderRadius: 3, border: "1px solid #ccc",
                  background: active ? "#2060c0" : "#fff",
                  color: active ? "#fff" : "#999",
                }}>
                  {label}
                </div>
              );
            })}
          </div>
        ))}

        {/* Holidays */}
        {field("Holidays", (
          <YearCalendar
            holidays={resource.holidays || []}
            onChange={(holidays) => onUpdate(resource.name, { holidays })}
          />
        ))}
      </div>
    </div>
  );
}

// ── Group Sidebar ──
function GroupSidebar({ group, gi, onUpdate }) {
  if (!group) return null;

  const field = (label, content) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 10, fontWeight: 600, color: "#888", textTransform: "uppercase", marginBottom: 3 }}>{label}</div>
      {content}
    </div>
  );

  const inputStyle = { width: "100%", padding: "5px 6px", fontSize: 12, border: "1px solid #ccc", borderRadius: 4, background: "#fff", color: "#333", boxSizing: "border-box" };
  const numStyle = { ...inputStyle, width: 70 };

  return (
    <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", overflowY: "auto", fontSize: 12 }}>
      <div style={{ padding: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 13, color: "#333", marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid #ddd" }}>
          Task Group
        </div>

        {field("Address", (
          <input style={inputStyle} value={group.address}
            onChange={(e) => onUpdate(gi, { address: e.target.value })} />
        ))}

        {field("Address Abbreviation", (
          <div>
            <input style={inputStyle} value={group.abbrev}
              onChange={(e) => onUpdate(gi, { abbrev: e.target.value })} />
            <div style={{ fontSize: 9, color: "#999", marginTop: 3 }}>
              Used in task names (e.g. "Repairs: {group.abbrev}")
            </div>
          </div>
        ))}

        {field("Beds", (
          <input type="number" style={numStyle} value={group.beds} min={0} step={1}
            onChange={(e) => onUpdate(gi, { beds: parseFloat(e.target.value) || 0 })} />
        ))}

        {field("Baths", (
          <input type="number" style={numStyle} value={group.baths} min={0} step={0.5}
            onChange={(e) => onUpdate(gi, { baths: parseFloat(e.target.value) || 0 })} />
        ))}

        {field("Tenancy Years", (
          <input type="number" style={numStyle} value={group.tenancyYears} min={0} step={1}
            onChange={(e) => onUpdate(gi, { tenancyYears: parseInt(e.target.value) || 0 })} />
        ))}

        {field("Display Name", (
          <div style={{ fontSize: 11, color: "#555", padding: "4px 0" }}>
            {groupName(group)}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Global Year Calendar (three-state: all, some, none) ──
function GlobalYearCalendar({ resources, onToggle }) {
  const [year, setYear] = useState(CURRENT_YEAR);
  const mAbbr = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const dAbbr = ["S","M","T","W","T","F","S"];

  // Build a map: dateKey → count of resources that have it
  const countMap = useMemo(() => {
    const m = {};
    resources.forEach(v => {
      (v.holidays || []).forEach(h => {
        const k = dateKey(h);
        m[k] = (m[k] || 0) + 1;
      });
    });
    return m;
  }, [resources]);

  const total = resources.length;

  const handleClick = (dt) => {
    const key = dateKey(dt);
    const count = countMap[key] || 0;
    if (count === 0 || (count > 0 && count < total)) {
      // empty or partial → add to all
      onToggle(dt, "addAll");
    } else {
      // filled → remove from all
      onToggle(dt, "removeAll");
    }
  };

  const renderMonth = (monthIdx) => {
    const firstDay = new Date(year, monthIdx, 1).getDay();
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);

    return (
      <div key={monthIdx} style={{ marginBottom: 8 }}>
        <div style={{ fontSize: 10, fontWeight: 600, color: "#555", marginBottom: 2, textAlign: "center" }}>
          {mAbbr[monthIdx]}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 0 }}>
          {dAbbr.map((d, i) => (
            <div key={`h-${i}`} style={{ fontSize: 7, textAlign: "center", color: "#bbb", padding: "1px 0" }}>{d}</div>
          ))}
          {cells.map((d, i) => {
            if (!d) return <div key={`e-${i}`} />;
            const dt = new Date(year, monthIdx, d);
            const key = dateKey(dt);
            const count = countMap[key] || 0;
            const isFull = count === total;
            const isPartial = count > 0 && count < total;
            return (
              <div key={`d-${i}`} onClick={() => handleClick(dt)} style={{
                fontSize: 7, textAlign: "center", padding: "2px 0",
                cursor: "pointer", borderRadius: 2,
                background: isFull ? "#e06060" : isPartial ? "repeating-linear-gradient(45deg, #e06060, #e06060 2px, #f8c0c0 2px, #f8c0c0 4px)" : "transparent",
                color: isFull ? "#fff" : isPartial ? "#fff" : "#555",
                fontWeight: (isFull || isPartial) ? 600 : 400,
              }}>
                {d}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div style={{ border: "1px solid #ddd", borderRadius: 4, background: "#fff", padding: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <button onClick={() => setYear(y => y - 1)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "#555", padding: "2px 4px" }}>◀</button>
        <span style={{ fontSize: 11, fontWeight: 600, color: "#444" }}>{year}</span>
        <button onClick={() => setYear(y => y + 1)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, color: "#555", padding: "2px 4px" }}>▶</button>
      </div>
      <div style={{ fontSize: 9, color: "#888", textAlign: "center", marginBottom: 4 }}>
        Click to toggle holidays across all resources
      </div>
      <div style={{ display: "flex", gap: 8, justifyContent: "center", marginBottom: 4 }}>
        <span style={{ fontSize: 8, display: "flex", alignItems: "center", gap: 3 }}>
          <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 1, background: "#e06060" }} /> All
        </span>
        <span style={{ fontSize: 8, display: "flex", alignItems: "center", gap: 3 }}>
          <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 1, background: "repeating-linear-gradient(45deg, #e06060, #e06060 2px, #f8c0c0 2px, #f8c0c0 4px)" }} /> Some
        </span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
        {Array.from({ length: 12 }, (_, i) => renderMonth(i))}
      </div>
    </div>
  );
}

// ── Project Sidebar ──
function ProjectSidebar({ projectStart, projectEnd, onStartChange, onEndChange, resources, onToggleGlobalHoliday }) {
  const field = (label, content) => (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 10, fontWeight: 600, color: "#888", textTransform: "uppercase", marginBottom: 3 }}>{label}</div>
      {content}
    </div>
  );

  return (
    <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", overflowY: "auto", fontSize: 12 }}>
      <div style={{ padding: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 13, color: "#333", marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid #ddd" }}>
          Project Settings
        </div>

        {field("Project Start", (
          <MiniCalendar value={projectStart} onChange={onStartChange} />
        ))}

        {field("Project End", (
          <MiniCalendar value={projectEnd} onChange={onEndChange} />
        ))}

        {field("Dates", (
          <div style={{ fontSize: 11, color: "#555" }}>
            <div>Start: {fmtDate(projectStart)}</div>
            <div>End: {fmtDate(projectEnd)}</div>
            <div style={{ color: "#999", marginTop: 2 }}>{diffD(projectStart, projectEnd)} calendar days</div>
          </div>
        ))}

        {field("Holidays", (
          <GlobalYearCalendar resources={resources} onToggle={onToggleGlobalHoliday} />
        ))}
      </div>
    </div>
  );
}

// ── Import Dialog ──
function ImportDialog({ onImport, onClose }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);

  const parseInput = (raw) => {
    if (!raw.trim()) { setPreview(null); setError(null); return; }
    const lines = raw.trim().split("\n").map(l => l.split("\t"));
    if (lines.length < 2) { setError("Need a header row and at least one data row"); setPreview(null); return; }

    // Match headers flexibly
    const headers = lines[0].map(h => h.trim().toLowerCase());
    const findCol = (...names) => headers.findIndex(h => names.some(n => h.includes(n)));
    const iAddr = findCol("address");
    const iAbbr = findCol("abbr", "abbreviation");
    const iBeds = findCol("bed");
    const iBaths = findCol("bath");
    const iCarpet = findCol("carpet");
    const iTenancy = findCol("tenancy", "tenure", "years", "yr");
    const iLastDay = findCol("last day", "last", "move out", "end of lease", "lease end");
    const iFirstDay = findCol("first day", "first", "move in", "start of lease", "lease start");

    if (iAddr < 0) { setError("Could not find 'Address' column"); setPreview(null); return; }
    if (iLastDay < 0) { setError("Could not find 'Last Day of Lease' column"); setPreview(null); return; }
    if (iFirstDay < 0) { setError("Could not find 'First Day of Lease' column"); setPreview(null); return; }

    const rows = [];
    const errors = [];
    for (let i = 1; i < lines.length; i++) {
      const r = lines[i];
      if (r.length <= 1 && !r[0]?.trim()) continue; // skip empty rows
      const addr = r[iAddr]?.trim() || "";
      if (!addr) continue;

      const lastDay = parseFlexDate(r[iLastDay]?.trim());
      const firstDay = parseFlexDate(r[iFirstDay]?.trim());
      if (!lastDay) { errors.push(`Row ${i + 1}: cannot parse last day "${r[iLastDay]?.trim()}"`); continue; }
      if (!firstDay) { errors.push(`Row ${i + 1}: cannot parse first day "${r[iFirstDay]?.trim()}"`); continue; }

      const carpetVal = iCarpet >= 0 ? (r[iCarpet]?.trim().toLowerCase() || "") : "y";
      const hasCarpet = carpetVal !== "n" && carpetVal !== "no";

      rows.push({
        address: addr,
        abbrev: iAbbr >= 0 ? (r[iAbbr]?.trim() || addr) : addr,
        beds: iBeds >= 0 ? (parseFloat(r[iBeds]?.trim()) || 0) : 0,
        baths: iBaths >= 0 ? (parseFloat(r[iBaths]?.trim()) || 0) : 0,
        tenancyYears: iTenancy >= 0 ? (parseInt(r[iTenancy]?.trim()) || 1) : 1,
        hasCarpet,
        startOfTurn: addD(lastDay, 1), // day after last day of lease
        endOfTurn: firstDay,
      });
    }

    if (errors.length > 0) { setError(errors.join("\n")); setPreview(rows.length > 0 ? rows : null); }
    else { setError(null); setPreview(rows); }
  };

  useEffect(() => { parseInput(text); }, [text]);

  const s = {
    overlay: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 },
    dialog: { background: "#fff", borderRadius: 8, padding: 20, width: 560, maxHeight: "80vh", display: "flex", flexDirection: "column", boxShadow: "0 8px 30px rgba(0,0,0,0.2)" },
    title: { fontWeight: 700, fontSize: 15, color: "#333", marginBottom: 12 },
    textarea: { width: "100%", height: 120, border: "1px solid #ccc", borderRadius: 4, padding: 8, fontSize: 11, fontFamily: "monospace", resize: "vertical", boxSizing: "border-box" },
    hint: { fontSize: 10, color: "#999", marginTop: 4, lineHeight: 1.4 },
    error: { fontSize: 11, color: "#c04040", marginTop: 8, whiteSpace: "pre-wrap", maxHeight: 60, overflow: "auto" },
    previewWrap: { marginTop: 12, maxHeight: 180, overflow: "auto", border: "1px solid #ddd", borderRadius: 4 },
    table: { width: "100%", fontSize: 10, borderCollapse: "collapse" },
    th: { padding: "4px 6px", background: "#f0f0f0", borderBottom: "1px solid #ddd", textAlign: "left", fontWeight: 600, color: "#555" },
    td: { padding: "3px 6px", borderBottom: "1px solid #eee", color: "#444" },
    buttons: { display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" },
    btn: { padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer", border: "1px solid #ccc", background: "#fff", color: "#555" },
    btnPrimary: { padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer", border: "1px solid #1a5cb0", background: "#2060c0", color: "#fff", fontWeight: 600 },
  };

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.dialog} onClick={(e) => e.stopPropagation()}>
        <div style={s.title}>Import from Spreadsheet</div>
        <div style={{ fontSize: 11, color: "#666", marginBottom: 8, lineHeight: 1.4 }}>
          Copy rows from Excel or Google Sheets and paste below. Expected columns:
          <br /><strong>Address, Abbreviation, Beds, Baths, Carpet?, Tenancy Years, Last Day of Lease, First Day of Lease</strong>
        </div>
        <textarea style={s.textarea} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Paste tab-separated data here (include header row)..." />
        <div style={s.hint}>
          Dates can be in most formats: 6/16/2026, June 16, 6/16, 2026-06-16, etc.
          If no year is given, the next upcoming occurrence is assumed.
        </div>

        {error && <div style={s.error}>{error}</div>}

        {preview && preview.length > 0 && (
          <div style={s.previewWrap}>
            <table style={s.table}>
              <thead>
                <tr>
                  <th style={s.th}>Address</th>
                  <th style={s.th}>Abbrev</th>
                  <th style={s.th}>Beds</th>
                  <th style={s.th}>Baths</th>
                  <th style={s.th}>Carpet</th>
                  <th style={s.th}>Yrs</th>
                  <th style={s.th}>Start of Turn</th>
                  <th style={s.th}>End of Turn</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((r, i) => (
                  <tr key={i}>
                    <td style={s.td}>{r.address}</td>
                    <td style={s.td}>{r.abbrev}</td>
                    <td style={s.td}>{r.beds}</td>
                    <td style={s.td}>{r.baths}</td>
                    <td style={s.td}>{r.hasCarpet ? "Yes" : "No"}</td>
                    <td style={s.td}>{r.tenancyYears}</td>
                    <td style={s.td}>{fmtDate(r.startOfTurn)}</td>
                    <td style={s.td}>{fmtDate(r.endOfTurn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div style={s.buttons}>
          <button style={s.btn} onClick={onClose}>Cancel</button>
          <button style={s.btnPrimary}
            disabled={!preview || preview.length === 0}
            onClick={() => { if (preview) onImport(preview); }}
          >Import {preview ? preview.length : 0} Group{preview?.length !== 1 ? "s" : ""}</button>
        </div>
      </div>
    </div>
  );
}

// ── Add Group Dialog ──
function AddGroupDialog({ onAdd, onClose }) {
  const [address, setAddress] = useState("");
  const [abbrev, setAbbrev] = useState("");
  const [beds, setBeds] = useState("");
  const [baths, setBaths] = useState("");
  const [carpet, setCarpet] = useState(true);
  const [tenancyYears, setTenancyYears] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [firstDay, setFirstDay] = useState("");
  const [error, setError] = useState(null);

  const handleSubmit = () => {
    if (!address.trim()) { setError("Address is required"); return; }
    const parsedLast = parseFlexDate(lastDay);
    if (!parsedLast) { setError(`Cannot parse Last Day of Lease: "${lastDay}"`); return; }
    const parsedFirst = parseFlexDate(firstDay);
    if (!parsedFirst) { setError(`Cannot parse First Day of Lease: "${firstDay}"`); return; }

    onAdd({
      address: address.trim(),
      abbrev: abbrev.trim() || address.trim(),
      beds: parseFloat(beds) || 0,
      baths: parseFloat(baths) || 0,
      tenancyYears: parseInt(tenancyYears) || 1,
      hasCarpet: carpet,
      startOfTurn: addD(parsedLast, 1),
      endOfTurn: parsedFirst,
    });
  };

  const s = {
    overlay: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 },
    dialog: { background: "#fff", borderRadius: 8, padding: 20, width: 400, boxShadow: "0 8px 30px rgba(0,0,0,0.2)" },
    title: { fontWeight: 700, fontSize: 15, color: "#333", marginBottom: 16 },
    field: { marginBottom: 12 },
    label: { fontSize: 10, fontWeight: 600, color: "#888", textTransform: "uppercase", marginBottom: 3, display: "block" },
    input: { width: "100%", padding: "6px 8px", fontSize: 12, border: "1px solid #ccc", borderRadius: 4, background: "#fff", color: "#333", boxSizing: "border-box" },
    row: { display: "flex", gap: 12 },
    half: { flex: 1 },
    error: { fontSize: 11, color: "#c04040", marginBottom: 8 },
    buttons: { display: "flex", gap: 8, marginTop: 16, justifyContent: "flex-end" },
    btn: { padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer", border: "1px solid #ccc", background: "#fff", color: "#555" },
    btnPrimary: { padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer", border: "1px solid #1a5cb0", background: "#2060c0", color: "#fff", fontWeight: 600 },
  };

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.dialog} onClick={(e) => e.stopPropagation()}>
        <div style={s.title}>Add Task Group</div>

        <div style={s.field}>
          <label style={s.label}>Address *</label>
          <input style={s.input} value={address} onChange={(e) => setAddress(e.target.value)}
            placeholder="e.g. 1012 NW 23rd St MH" />
        </div>

        <div style={s.field}>
          <label style={s.label}>Abbreviation</label>
          <input style={s.input} value={abbrev} onChange={(e) => setAbbrev(e.target.value)}
            placeholder="Defaults to address if blank" />
        </div>

        <div style={s.row}>
          <div style={{ ...s.field, ...s.half }}>
            <label style={s.label}>Beds</label>
            <input type="number" style={s.input} value={beds} min={0} step={1}
              onChange={(e) => setBeds(e.target.value)} placeholder="0" />
          </div>
          <div style={{ ...s.field, ...s.half }}>
            <label style={s.label}>Baths</label>
            <input type="number" style={s.input} value={baths} min={0} step={0.5}
              onChange={(e) => setBaths(e.target.value)} placeholder="0" />
          </div>
          <div style={{ ...s.field, ...s.half }}>
            <label style={s.label}>Tenancy Years</label>
            <input type="number" style={s.input} value={tenancyYears} min={0} step={1}
              onChange={(e) => setTenancyYears(e.target.value)} placeholder="1" />
          </div>
        </div>

        <div style={s.field}>
          <label style={{ ...s.label, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={carpet} onChange={(e) => setCarpet(e.target.checked)} />
            <span style={{ textTransform: "none", fontSize: 12, fontWeight: 400, color: "#444" }}>Carpet cleaning (Diamond Clean)</span>
          </label>
        </div>

        <div style={s.row}>
          <div style={{ ...s.field, ...s.half }}>
            <label style={s.label}>Last Day of Lease *</label>
            <input style={s.input} value={lastDay} onChange={(e) => setLastDay(e.target.value)}
              placeholder="e.g. 7/15/2026" />
          </div>
          <div style={{ ...s.field, ...s.half }}>
            <label style={s.label}>First Day of Lease *</label>
            <input style={s.input} value={firstDay} onChange={(e) => setFirstDay(e.target.value)}
              placeholder="e.g. 7/29/2026" />
          </div>
        </div>

        {error && <div style={s.error}>{error}</div>}

        <div style={s.buttons}>
          <button style={s.btn} onClick={onClose}>Cancel</button>
          <button style={s.btnPrimary} onClick={handleSubmit}>Add Group</button>
        </div>
      </div>
    </div>
  );
}

// ── Report Data Gathering (shared by PDF/CSV) ──
const fmtReportDate = (dt) => {
  const days = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const mons = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${days[dt.getDay()]}, ${mons[dt.getMonth()]} ${dt.getDate()}`;
};

function gatherResourceReport(resourceName, groups, getResource) {
  const rows = [];
  groups.forEach((g, gi) => {
    g.tasks.forEach((t, ti) => {
      if (t.resource !== resourceName) return;
      const resource = getResource(t.resource);
      const span = resource.milestone ? 0 : calendarSpan(t.start, t.dur, resource.workDays, resource.holidays);
      const endDate = resource.milestone ? t.start : addD(t.start, Math.max(span - 1, 0));
      rows.push({
        taskNum: `${gi + 1}.${ti + 1}`,
        address: groupName(g),
        task: t.baseName,
        start: fmtReportDate(t.start),
        end: fmtReportDate(endDate),
        notes: "",
        _sortDate: t.start,
      });
    });
  });
  // Sort by start date
  rows.sort((a, b) => a._sortDate - b._sortDate);
  rows.forEach(r => { delete r._sortDate; });
  return rows;
}

function gatherResourceReportCSV(resourceName, groups, getResource) {
  const rows = gatherResourceReport(resourceName, groups, getResource);
  const header = ["#", "Address (beds/baths) tenancy", "Task", "Start", "End", "Notes"];
  const lines = [header.join(",")];
  rows.forEach(r => {
    lines.push([r.taskNum, `"${r.address}"`, `"${r.task}"`, `"${r.start}"`, `"${r.end}"`, `"${r.notes}"`].join(","));
  });
  return lines.join("\n");
}

// ── Diff: compare resource tasks between old version and current ──
function diffResourceTasks(resourceName, oldGroups, newGroups, getResourceFromList) {
  // Build task list for a resource from a set of groups
  const tasksForResource = (groups) => {
    const list = [];
    groups.forEach((g, gi) => {
      g.tasks.forEach((t, ti) => {
        if (t.resource !== resourceName) return;
        const key = `${g.address}||${t.baseName}`;
        const startStr = t.start instanceof Date ? t.start.toISOString().slice(0, 10) : (typeof t.start === "string" ? t.start.slice(0, 10) : "");
        list.push({ key, address: groupName(g), task: t.baseName, start: startStr, dur: t.dur, gi, ti, rawStart: t.start instanceof Date ? t.start : (t.start ? new Date(t.start) : null) });
      });
    });
    return list;
  };

  const oldTasks = tasksForResource(oldGroups);
  const newTasks = tasksForResource(newGroups);

  const oldMap = {};
  oldTasks.forEach(t => { oldMap[t.key] = t; });
  const newMap = {};
  newTasks.forEach(t => { newMap[t.key] = t; });

  const changes = [];

  // Display helpers: current line number (#), report-style start/end, compact old range
  const res = getResourceFromList ? getResourceFromList(resourceName) : null;
  const fmtMD = (dt) => `${dt.getMonth() + 1}/${String(dt.getDate()).padStart(2, "0")}`;
  const endOf = (t) => {
    if (!t.rawStart) return null;
    if (res && res.milestone) return t.rawStart;
    const span = res ? calendarSpan(t.rawStart, t.dur, res.workDays, res.holidays) : t.dur;
    return addD(t.rawStart, Math.max(span - 1, 0));
  };
  const mdRange = (t) => {
    if (!t.rawStart) return "";
    const e = endOf(t);
    return e && dateKey(e) !== dateKey(t.rawStart) ? `${fmtMD(t.rawStart)}-${fmtMD(e)}` : fmtMD(t.rawStart);
  };
  const withDisplay = (t, hasCurrentNum) => {
    const e = endOf(t);
    return {
      num: hasCurrentNum ? `${t.gi + 1}.${t.ti + 1}` : "\u2013",
      startDisp: t.rawStart ? fmtReportDate(t.rawStart) : "",
      endDisp: e ? fmtReportDate(e) : "",
    };
  };

  // Added: in new but not in old
  newTasks.forEach(t => {
    if (!oldMap[t.key]) {
      changes.push({ ...t, ...withDisplay(t, true), change: "added" });
    }
  });

  // Deleted: in old but not in new (shows the dates it had; no current line number)
  oldTasks.forEach(t => {
    if (!newMap[t.key]) {
      changes.push({ ...t, ...withDisplay(t, false), change: "deleted" });
    }
  });

  // Changed: in both, check for differences (name can't differ here — it's part of the key)
  newTasks.forEach(nt => {
    const ot = oldMap[nt.key];
    if (!ot) return;
    if (ot.start !== nt.start || ot.dur !== nt.dur) {
      changes.push({ ...nt, ...withDisplay(nt, true), change: "changed", changeDetails: `Dates changed from ${mdRange(ot)}` });
    }
  });

  // Rename detection: pair an added + deleted task at the same address.
  // Prefer an exact date match; otherwise pair only when that address has exactly
  // one added and one deleted (unambiguous). Anything else stays added/deleted.
  const addedList = changes.filter(c => c.change === "added");
  const deletedList = changes.filter(c => c.change === "deleted");
  const paired = new Set();
  const renames = [];
  addedList.forEach(a => {
    const cands = deletedList.filter(d => d.address === a.address && !paired.has(d.key));
    let match = cands.find(d => d.start === a.start && d.dur === a.dur);
    if (!match && cands.length === 1 && addedList.filter(x => x.address === a.address).length === 1) {
      match = cands[0];
    }
    if (!match) return;
    paired.add(a.key);
    paired.add(match.key);
    const details = [`Renamed from "${match.task}"`];
    if (match.start !== a.start || match.dur !== a.dur) details.push(`Dates changed from ${mdRange(match)}`);
    renames.push({ ...a, change: "renamed", changeDetails: details.join(", ") });
  });
  if (renames.length > 0) {
    return changes.filter(c => !paired.has(c.key)).concat(renames);
  }
  return changes;
}

// ── Report Dialog ──
function ReportDialog({ groups, resources, getResource, saveVersion, versionList, versionSnapsRef, onClose }) {
  const [checkedResources, setCheckedResources] = useState(new Set());
  const [previewResource, setPreviewResource] = useState("");
  const [compareVersions, setCompareVersions] = useState({}); // resourceName -> version id

  const resourcesWithTasks = useMemo(() => {
    const names = new Set();
    groups.forEach(g => g.tasks.forEach(t => names.add(t.resource)));
    return resources.filter(v => names.has(v.name) && !v.milestone);
  }, [groups, resources]);

  // Show all versions in dropdowns
  const numberedVersions = useMemo(() => {
    return (versionList || []).filter(v => v.name);
  }, [versionList]);

  const allChecked = checkedResources.size === resourcesWithTasks.length && resourcesWithTasks.length > 0;
  const toggleAll = () => {
    if (allChecked) setCheckedResources(new Set());
    else setCheckedResources(new Set(resourcesWithTasks.map(v => v.name)));
  };
  const toggleResource = (name) => {
    setCheckedResources(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const previewData = useMemo(() => {
    if (!previewResource) return [];
    return gatherResourceReport(previewResource, groups, getResource);
  }, [previewResource, groups, getResource]);

  // Deserialize groups from a version snapshot
  const deserializeGroups = (snapGroups) => {
    return JSON.parse(JSON.stringify(snapGroups), (k, v) => {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v);
      return v;
    });
  };

  const getChangesForResource = (resourceName) => {
    const versionId = compareVersions[resourceName];
    if (!versionId) return [];
    const snap = versionSnapsRef?.current?.[versionId];
    if (!snap) return [];
    const oldGroups = deserializeGroups(snap.groups);
    return diffResourceTasks(resourceName, oldGroups, groups, getResource);
  };

  const getCompareInfo = (resourceName) => {
    const versionId = compareVersions[resourceName];
    if (!versionId) return null;
    const v = (versionList || []).find(x => x.id === versionId);
    return v ? { name: v.name, timestamp: v.timestamp } : null;
  };

  const pillStyle = (type) => {
    const colors = { added: "#22863a", deleted: "#cb2431", changed: "#b08800", renamed: "#6f42c1" };
    const bgs = { added: "#dcffe4", deleted: "#ffeef0", changed: "#fff8c5", renamed: "#f5f0ff" };
    return `display:inline-block;padding:1px 6px;border-radius:8px;font-size:9px;font-weight:600;color:${colors[type] || "#555"};background:${bgs[type] || "#eee"};margin-left:4px;`;
  };

  const REPORT_STYLES = `<style>
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 11px; color: #333; margin: 24px; }
  h1 { font-size: 20px; font-weight: 700; margin: 0 0 2px; }
  h2 { font-size: 14px; font-weight: 500; color: #555; margin: 0 0 2px; display: flex; align-items: center; gap: 6px; }
  .version { font-size: 10px; color: #999; margin: 0 0 16px; }
  .version .vnum { font-style: italic; font-size: 9px; color: #aaa; }
  .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
  table { border-collapse: collapse; width: 100%; margin-bottom: 8px; }
  th { text-align: left; padding: 5px 8px; border-bottom: 2px solid #333; font-size: 10px; text-transform: uppercase; color: #666; white-space: nowrap; }
  td { padding: 4px 8px; border-bottom: 1px solid #ddd; font-size: 11px; }
  td.notes { width: 100%; }
  tr:nth-child(even) { background: #f9f9f9; }
  .report-page { break-after: page; page-break-after: always; }
  .report-page:last-child { break-after: auto; page-break-after: auto; }
  @media print {
    body { margin: 12px; }
    table { width: 100%; }
  }
</style>`;

  const buildReportBody = (resourceName, versionLabel, versionTimestamp) => {
    const resource = resources.find(v => v.name === resourceName);
    const data = gatherResourceReport(resourceName, groups, getResource);
    const changes = getChangesForResource(resourceName);
    const compareInfo = getCompareInfo(resourceName);
    const tsDisplay = versionTimestamp ? new Date(versionTimestamp).toLocaleString() : new Date().toLocaleString();

    let changesHTML = "";
    if (changes.length > 0 && compareInfo) {
      const compareTs = new Date(compareInfo.timestamp).toLocaleString();
      changesHTML = `
<h3 style="font-size:12px;font-weight:700;color:#333;margin:20px 0 6px;">Changes since ${escapeHtml(compareTs)} <span style="font-size:10px;font-weight:400;font-style:italic;color:#888">${escapeHtml(compareInfo.name)}</span></h3>
<table>
  <thead><tr><th>#</th><th>Address</th><th>Task</th><th>Start</th><th>End</th><th style="width:100%">Notes</th></tr></thead>
  <tbody>${changes.map((c, i) => {
    const pillText = (c.change === "changed" || c.change === "renamed") ? c.changeDetails : c.change === "added" ? "Task added" : "Task deleted";
    const pill = `<span style="${pillStyle(c.change)}">${escapeHtml(pillText)}</span>`;
    const cell = (v) => `<td style="white-space:nowrap;padding:4px 8px;border-bottom:1px solid #ddd;font-size:11px">${escapeHtml(v || "")}</td>`;
    return `<tr style="background:${i % 2 ? "#f9f9f9" : "transparent"}">${cell(c.num)}${cell(c.address)}${cell(c.task)}${cell(c.startDisp)}${cell(c.endDisp)}<td style="padding:4px 8px;border-bottom:1px solid #ddd;font-size:11px;width:100%">${pill}</td></tr>`;
  }).join("")}</tbody>
</table>`;
    }

    return `<h1>BeaverPads turnover jobs</h1>
<h2><span class="swatch" style="background:${resource?.color || '#ccc'}"></span>${escapeHtml(resourceName)}</h2>
<div class="version">${escapeHtml(tsDisplay)} <span class="vnum">${escapeHtml(versionLabel)}</span></div>
<table>
  <thead><tr><th>#</th><th>Address (beds/baths) tenancy</th><th>Task</th><th>Start</th><th>End</th><th style="width:100%">Notes</th></tr></thead>
  <tbody>${data.map(r => `<tr><td style="white-space:nowrap">${escapeHtml(r.taskNum)}</td><td style="white-space:nowrap;padding-right:14px">${escapeHtml(r.address)}</td><td style="white-space:nowrap">${escapeHtml(r.task)}</td><td style="white-space:nowrap">${escapeHtml(r.start)}</td><td style="white-space:nowrap">${escapeHtml(r.end)}</td><td class="notes"></td></tr>`).join("")}</tbody>
</table>
${changesHTML}`;
  };

  const handlePrintAll = () => {
    // Auto-save a version before exporting — this is the version number shown on reports
    const versionName = saveVersion ? saveVersion() : null;
    const timestamp = new Date().toISOString();
    const label = versionName || "Draft";

    const resourceList = resourcesWithTasks.filter(v => checkedResources.has(v.name));
    if (resourceList.length === 0) return;
    const bodies = resourceList
      .map(v => `<div class="report-page">${buildReportBody(v.name, label, timestamp)}</div>`)
      .join("");
    const title = resourceList.length === 1
      ? `${resourceList[0].name} \u2014 Turnover Schedule`
      : `Turnover Schedule \u2014 ${resourceList.length} reports`;
    const w = window.open("", "_blank", "width=800,height=600");
    if (!w) return;
    w.document.write(`<!DOCTYPE html><html><head><title>${escapeHtml(title)}</title>${REPORT_STYLES}</head><body>${bodies}</body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 300);
  };

  const handleExcel = async () => {
    // Same version behavior as PDF: the export is stamped with a saved version label
    const versionName = saveVersion ? saveVersion() : null;
    const timestamp = new Date().toISOString();
    const label = versionName || "Draft";
    const resourceList = resourcesWithTasks.filter(v => checkedResources.has(v.name));
    if (resourceList.length === 0) return;

    let ExcelJS;
    try {
      ExcelJS = (await import("exceljs")).default;
    } catch (e) {
      console.error("exceljs not available:", e);
      alert("Excel export requires the exceljs package. Run `npm install exceljs` in the project and redeploy.");
      return;
    }

    const toARGB = (hex) => {
      const raw = (hex || "#888888").replace("#", "");
      const full = raw.length === 3 ? raw.split("").map(ch => ch + ch).join("") : raw;
      return ("FF" + full.toUpperCase()).slice(0, 8);
    };

    const wb = new ExcelJS.Workbook();
    const tsDisplay = new Date(timestamp).toLocaleString();
    const usedNames = new Set();
    const pillFg = { added: "FF22863A", deleted: "FFCB2431", changed: "FFB08800", renamed: "FF6F42C1" };

    resourceList.forEach(v => {
      let sheetName = v.name.replace(/[\[\]:*?/\\]/g, "-").slice(0, 31) || "Sheet";
      while (usedNames.has(sheetName)) sheetName = sheetName.slice(0, 28) + "~" + usedNames.size;
      usedNames.add(sheetName);
      const ws = wb.addWorksheet(sheetName);
      ws.columns = [{ width: 5 }, { width: 36 }, { width: 24 }, { width: 12 }, { width: 12 }, { width: 32 }];

      const titleRow = ws.addRow(["BeaverPads turnover jobs"]);
      titleRow.font = { bold: true, size: 15 };
      const nameRow = ws.addRow([""]);
      nameRow.getCell(1).value = { richText: [
        { text: "\u25A0 ", font: { color: { argb: toARGB(v.color) }, size: 12 } },
        { text: v.name, font: { bold: true, size: 12 } },
      ] };
      const verRow = ws.addRow([`${tsDisplay}  ${label}`]);
      verRow.font = { size: 9, color: { argb: "FF999999" } };
      ws.addRow([]);

      const header = ws.addRow(["#", "Address (beds/baths) tenancy", "Task", "Start", "End", "Notes"]);
      header.font = { bold: true, size: 9, color: { argb: "FF666666" } };
      header.eachCell(c => { c.border = { bottom: { style: "medium", color: { argb: "FF333333" } } }; });

      const data = gatherResourceReport(v.name, groups, getResource);
      data.forEach((r) => {
        const row = ws.addRow([r.taskNum, r.address, r.task, r.start, r.end, ""]);
        row.eachCell({ includeEmpty: true }, c => { c.border = { bottom: { style: "thin", color: { argb: "FFDDDDDD" } } }; });
      });

      const changes = getChangesForResource(v.name);
      const compareInfo = getCompareInfo(v.name);
      if (changes.length > 0 && compareInfo) {
        ws.addRow([]);
        const chTitle = ws.addRow([`Changes since ${new Date(compareInfo.timestamp).toLocaleString()}  ${compareInfo.name || ""}`]);
        chTitle.font = { bold: true, size: 11 };
        const chHeader = ws.addRow(["#", "Address", "Task", "Start", "End", "Notes"]);
        chHeader.font = { bold: true, size: 9, color: { argb: "FF666666" } };
        chHeader.eachCell(c => { c.border = { bottom: { style: "medium", color: { argb: "FF333333" } } }; });
        changes.forEach(c => {
          const text = (c.change === "changed" || c.change === "renamed") ? c.changeDetails : c.change === "added" ? "Task added" : "Task deleted";
          const row = ws.addRow([c.num || "", c.address, c.task, c.startDisp || "", c.endDisp || "", text]);
          row.getCell(6).font = { color: { argb: pillFg[c.change] || "FF555555" }, bold: true, size: 9 };
          row.eachCell({ includeEmpty: true }, cell => { cell.border = { bottom: { style: "thin", color: { argb: "FFDDDDDD" } } }; });
        });
      }
    });

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateStr = new Date().toISOString().slice(0, 10);
    const safe = (s) => s.replace(/[/\\:*?"<>|]/g, "-");
    a.href = url;
    a.download = resourceList.length === 1 ? `${safe(resourceList[0].name)} turnover ${dateStr}.xlsx` : `Turnover reports ${dateStr}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleCSV = () => {
    const csv = gatherResourceReportCSV(previewResource, groups, getResource);
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${previewResource.replace(/[^a-zA-Z0-9]/g, "_")}_schedule.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = {
    overlay: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 },
    dialog: { background: "#fff", borderRadius: 8, padding: 20, width: 800, maxHeight: "85vh", display: "flex", flexDirection: "column", boxShadow: "0 8px 30px rgba(0,0,0,0.2)" },
    title: { fontWeight: 700, fontSize: 15, color: "#333", marginBottom: 12 },
    body: { display: "flex", gap: 16, flex: 1, minHeight: 0, marginBottom: 12 },
    resourceList: { width: 260, flexShrink: 0, border: "1px solid #ddd", borderRadius: 4, overflowY: "auto", background: "#fafafa" },
    resourceItem: (previewing) => ({
      display: "flex", flexDirection: "column", padding: "5px 8px", fontSize: 11,
      cursor: "pointer", background: previewing ? "#e8f0fc" : "transparent",
      borderBottom: "1px solid #eee",
    }),
    previewWrap: { flex: 1, overflow: "auto", border: "1px solid #ddd", borderRadius: 4 },
    table: { width: "100%", fontSize: 10, borderCollapse: "collapse" },
    th: { padding: "4px 6px", background: "#f0f0f0", borderBottom: "1px solid #ddd", textAlign: "left", fontWeight: 600, color: "#555", position: "sticky", top: 0 },
    td: { padding: "3px 6px", borderBottom: "1px solid #eee", color: "#444" },
    buttons: { display: "flex", gap: 8, justifyContent: "flex-end", alignItems: "center" },
    btn: { padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer", border: "1px solid #ccc", background: "#fff", color: "#555" },
    btnPrimary: { padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer", border: "1px solid #1a5cb0", background: "#2060c0", color: "#fff", fontWeight: 600 },
  };

  return (
    <div style={s.overlay} onClick={onClose}>
      <div style={s.dialog} onClick={(e) => e.stopPropagation()}>
        <div style={s.title}>Resource Reports</div>

        <div style={s.body}>
          {/* Resource checklist with compare dropdowns */}
          <div style={s.resourceList}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 8px", borderBottom: "2px solid #ddd", fontWeight: 600, fontSize: 11, cursor: "pointer" }}
              onClick={toggleAll}>
              <input type="checkbox" checked={allChecked} readOnly style={{ cursor: "pointer" }} />
              <span>Select All</span>
            </div>
            {resourcesWithTasks.map(v => {
              const checked = checkedResources.has(v.name);
              const previewing = previewResource === v.name;
              return (
                <div key={v.name} style={s.resourceItem(previewing)}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={checked}
                      onChange={() => toggleResource(v.name)}
                      style={{ cursor: "pointer", flexShrink: 0 }} />
                    <div style={{ width: 8, height: 8, borderRadius: 2, background: v.color, flexShrink: 0, border: "1px solid rgba(0,0,0,0.1)" }} />
                    <span onClick={() => setPreviewResource(v.name)}
                      style={{ flex: 1, cursor: "pointer" }}>{v.name}</span>
                  </div>
                  <div style={{ marginTop: 3, marginLeft: 20 }}>
                    <select
                      value={compareVersions[v.name] || ""}
                      disabled={!checked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => { e.stopPropagation(); setCompareVersions(prev => ({ ...prev, [v.name]: e.target.value })); }}
                      style={{ width: "100%", padding: "2px 4px", fontSize: 10, border: "1px solid #ccc", borderRadius: 3, color: checked ? "#555" : "#bbb", background: checked ? "#fff" : "#f0f0f0", cursor: checked ? "pointer" : "default" }}
                    >
                      <option value="">No change tracking</option>
                      {numberedVersions.map(ver => (
                        <option key={ver.id} value={ver.id}>Changes since {ver.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Preview */}
          <div style={s.previewWrap}>
            {previewResource && previewData.length > 0 ? (
              <div>
                <table style={s.table}>
                  <thead>
                    <tr>
                      <th style={s.th}>#</th>
                      <th style={s.th}>Address (beds/baths) tenancy</th>
                      <th style={s.th}>Task</th>
                      <th style={s.th}>Start</th>
                      <th style={s.th}>End</th>
                      <th style={s.th}>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewData.map((r, i) => (
                      <tr key={i} style={{ background: i % 2 === 0 ? "transparent" : "#f9f9f9" }}>
                        <td style={s.td}>{r.taskNum}</td>
                        <td style={s.td}>{r.address}</td>
                        <td style={s.td}>{r.task}</td>
                        <td style={s.td}>{r.start}</td>
                        <td style={s.td}>{r.end}</td>
                        <td style={s.td}>{r.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(() => {
                  const changes = getChangesForResource(previewResource);
                  const info = getCompareInfo(previewResource);
                  if (changes.length === 0 || !info) return null;
                  const compareTs = new Date(info.timestamp).toLocaleString();
                  const pillColors = { added: { bg: "#dcffe4", fg: "#22863a" }, deleted: { bg: "#ffeef0", fg: "#cb2431" }, changed: { bg: "#fff8c5", fg: "#b08800" }, renamed: { bg: "#f5f0ff", fg: "#6f42c1" } };
                  return (
                    <div style={{ padding: "8px 0" }}>
                      <div style={{ padding: "4px 6px", marginBottom: 4 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: "#333" }}>Changes since {compareTs}</span>
                        {" "}<span style={{ fontSize: 9, fontStyle: "italic", color: "#999" }}>{info.name}</span>
                      </div>
                      <table style={s.table}>
                        <thead>
                          <tr>
                            <th style={s.th}>#</th>
                            <th style={s.th}>Address</th>
                            <th style={s.th}>Task</th>
                            <th style={s.th}>Start</th>
                            <th style={s.th}>End</th>
                            <th style={s.th}>Notes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {changes.map((c, i) => {
                            const pc = pillColors[c.change] || { bg: "#eee", fg: "#555" };
                            const pillText = (c.change === "changed" || c.change === "renamed") ? c.changeDetails : c.change === "added" ? "Task added" : "Task deleted";
                            return (
                              <tr key={i} style={{ background: i % 2 === 0 ? "transparent" : "#f9f9f9" }}>
                                <td style={s.td}>{c.num || ""}</td>
                                <td style={s.td}>{c.address}</td>
                                <td style={s.td}>{c.task}</td>
                                <td style={s.td}>{c.startDisp || ""}</td>
                                <td style={s.td}>{c.endDisp || ""}</td>
                                <td style={s.td}><span style={{ display: "inline-block", padding: "1px 6px", borderRadius: 8, fontSize: 9, fontWeight: 600, color: pc.fg, background: pc.bg }}>{pillText}</span></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            ) : (
              <div style={{ color: "#999", fontSize: 12, textAlign: "center", padding: 40 }}>
                {previewResource ? `No tasks found for ${previewResource}` : "Click a resource name to preview their report"}
              </div>
            )}
          </div>
        </div>

        <div style={s.buttons}>
          <span style={{ fontSize: 11, color: "#888", marginRight: "auto" }}>
            {checkedResources.size > 0 ? `${checkedResources.size} resource${checkedResources.size !== 1 ? "s" : ""} selected` : ""}
          </span>
          <button style={s.btn} onClick={onClose}>Close</button>
          {previewResource && previewData.length > 0 && (
            <button style={s.btn} onClick={handleCSV}>Export CSV</button>
          )}
          {checkedResources.size > 0 && (
            <button style={s.btnPrimary} onClick={handlePrintAll}>
              Save PDF{checkedResources.size > 1 ? ` (${checkedResources.size})` : ""}
            </button>
          )}
          {checkedResources.size > 0 && (
            <button style={s.btnPrimary} onClick={handleExcel}>
              Save Excel{checkedResources.size > 1 ? ` (${checkedResources.size})` : ""}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main Component ──
export default function TurnTamer() {
  const [groups, setGroups] = useState([]);
  const [resources, setResources] = useState(INITIAL_RESOURCES);
  const [taskTemplate, setTaskTemplate] = useState(DEFAULT_TASK_TEMPLATE);
  const [projectStart, setProjectStart] = useState(D(CURRENT_YEAR, 6, 16));
  const [projectEnd, setProjectEnd] = useState(D(CURRENT_YEAR, 7, 5));
  const [viewMode, setViewMode] = useState("gantt"); // "gantt" | "resource"
  const [collapsed, setCollapsed] = useState({});
  const [hoveredBar, setHoveredBar] = useState(null);
  const [selected, setSelected] = useState(null); // { gi, ti }
  const [selectedResource, setSelectedResource] = useState(null); // resource name
  const [selectedProject, setSelectedProject] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState(null); // group index
  const [drag, setDrag] = useState(null);
  const [zoom, setZoom] = useState(100);
  const dayW = Math.round(BASE_DAY_W * (zoom || 100) / 100);
  const snapToDay = (x) => Math.round(x / dayW) * dayW;
  const [splitRatio, setSplitRatio] = useState(0.5); // 0–1, top pane fraction
  const [splitDrag, setSplitDrag] = useState(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [storageLoaded, setStorageLoaded] = useState(false);
  const [dragReorderGi, setDragReorderGi] = useState(null);
  const [dragOverGi, setDragOverGi] = useState(null);
  const [dragTaskSource, setDragTaskSource] = useState(null); // {gi, ti}
  const [dragTaskTarget, setDragTaskTarget] = useState(null); // {gi, ti}
  const [dragReorderRes, setDragReorderRes] = useState(null); // resource name being dragged
  const [dragOverRes, setDragOverRes] = useState(null); // resource name hovered over
  const [deleteHint, setDeleteHint] = useState(null);
  const [showVersions, setShowVersions] = useState(false);
  const [versionList, setVersionList] = useState([]);
  const [viewingVersion, setViewingVersion] = useState(null); // {id, name, timestamp}
  const [savedState, setSavedState] = useState(null); // stashed live state during preview
  const [renamingId, setRenamingId] = useState(null);
  const [versionMenuId, setVersionMenuId] = useState(null); // which version's ⋮ menu is open
  const [confirmRestore, setConfirmRestore] = useState(null); // version entry to confirm restore
  const versionSnapsRef = useRef({}); // in-memory cache of version snapshots

  // ── Auth State ──
  const [authUser, setAuthUser] = useState(null); // Firebase user object or null
  const [authLoading, setAuthLoading] = useState(true);
  const [firebaseReady, setFirebaseReady] = useState(false);
  // In artifact sandbox (no Firebase): owner mode for testing. In production: check auth.
  const isOwner = firebaseReady ? (authUser && authUser.uid === OWNER_UID) : true;

  useEffect(() => {
    let unsub = null;
    initFirebase().then(fb => {
      if (fb) {
        setFirebaseReady(true);
        unsub = fb.authMod.onAuthStateChanged(fb.auth, (user) => {
          setAuthUser(user);
          setAuthLoading(false);
          if (user) console.log("Signed in as:", user.displayName, "UID:", user.uid);
        });
      } else {
        // Artifact sandbox — no auth, owner mode for testing
        setAuthLoading(false);
      }
    });
    return () => { if (unsub) unsub(); };
  }, []);

  const handleLogin = async () => {
    if (!_fb) return;
    try { await _fb.authMod.signInWithPopup(_fb.auth, _fb.provider); }
    catch (e) { console.error("Login failed:", e); }
  };
  const handleLogout = async () => {
    if (!_fb) return;
    try { await _fb.authMod.signOut(_fb.auth); }
    catch (e) { console.error("Logout failed:", e); }
  };
  const ganttRef = useRef(null);
  const outlineRef = useRef(null);
  const headerRef = useRef(null);

  // ── Undo/Redo ──
  const historyRef = useRef([]);
  const historyPosRef = useRef(-1);
  const restoringRef = useRef(false);
  const lastPushTimeRef = useRef(0);
  const groupsRef = useRef(groups);
  const resourcesRef = useRef(resources);
  const taskTemplateRef = useRef(taskTemplate);
  groupsRef.current = groups;
  resourcesRef.current = resources;
  taskTemplateRef.current = taskTemplate;

  const takeSnap = useCallback(() => ({
    groups: JSON.parse(JSON.stringify(groupsRef.current, (k, v) => v instanceof Date ? v.toISOString() : v)),
    resources: JSON.parse(JSON.stringify(resourcesRef.current, (k, v) => v instanceof Date ? v.toISOString() : v)),
    taskTemplate: JSON.parse(JSON.stringify(taskTemplateRef.current)),
  }), []);

  // Push current state onto undo stack BEFORE a mutation.
  // dedupe=true batches rapid calls (typing) within 600ms.
  const pushUndo = useCallback((dedupe = false) => {
    if (restoringRef.current) return;
    const now = Date.now();
    if (dedupe && now - lastPushTimeRef.current < 600) return;
    lastPushTimeRef.current = now;
    const snap = takeSnap();
    historyRef.current = historyRef.current.slice(0, historyPosRef.current + 1);
    historyRef.current.push(snap);
    if (historyRef.current.length > 50) historyRef.current.shift();
    historyPosRef.current = historyRef.current.length - 1;
  }, [takeSnap]);

  const restoreSnap = useCallback((snap) => {
    restoringRef.current = true;
    const parseDates = (obj) => JSON.parse(JSON.stringify(obj), (k, v) => {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v);
      return v;
    });
    setGroups(parseDates(snap.groups));
    setResources(parseDates(snap.resources));
    if (snap.taskTemplate) setTaskTemplate(snap.taskTemplate);
    setTimeout(() => { restoringRef.current = false; }, 150);
  }, []);

  const undo = useCallback(() => {
    const pos = historyPosRef.current;
    if (pos < 0) return;
    // If we're at the tip, save current state so we can redo back to it
    if (pos === historyRef.current.length - 1) {
      const snap = takeSnap();
      historyRef.current.push(snap);
    }
    historyPosRef.current = pos - 1 >= 0 ? pos - 1 : 0;
    restoreSnap(historyRef.current[historyPosRef.current]);
  }, [restoreSnap, takeSnap]);

  const redo = useCallback(() => {
    const pos = historyPosRef.current;
    if (pos >= historyRef.current.length - 1) return;
    historyPosRef.current = pos + 1;
    restoreSnap(historyRef.current[pos + 1]);
  }, [restoreSnap]);

  // Seed initial snapshot once storage is loaded
  useEffect(() => {
    if (!storageLoaded) return;
    if (historyRef.current.length === 0) {
      const snap = takeSnap();
      historyRef.current.push(snap);
      historyPosRef.current = 0;
    }
  }, [storageLoaded, takeSnap]);

  // Keyboard shortcuts
  const rootRef = useRef(null);
  // Auto-focus root for keyboard shortcuts
  useEffect(() => { if (rootRef.current) rootRef.current.focus(); }, []);

  // Close version context menu on outside click
  useEffect(() => {
    if (versionMenuId === null) return;
    const handler = () => setVersionMenuId(null);
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [versionMenuId]);

  // Load persisted settings once auth status is known
  // Re-runs when authUser changes (e.g. employee logs in after page load)
  useEffect(() => {
    if (authLoading) return; // wait until Firebase auth resolves
    (async () => {
      try {
        const res = await appStorage.get("tt-settings");
        if (res && res.value) {
          const data = JSON.parse(res.value);
          if (data.resources) {
            setResources(data.resources.map(v => ({
              ...v,
              holidays: (v.holidays || []).map(h => new Date(h)),
            })));
          }
          if (data.projectStart) setProjectStart(new Date(data.projectStart));
          if (data.projectEnd) setProjectEnd(new Date(data.projectEnd));
          if (data.groups) {
            setGroups(data.groups.map(g => ({
              ...g,
              tasks: g.tasks.map(t => ({
                ...t,
                start: new Date(t.start),
              })),
            })));
          }
          if (data.taskTemplate) {
            setTaskTemplate(data.taskTemplate);
          }
        }
      } catch (e) { /* no saved data */ }
      setStorageLoaded(true);
    })();
  }, [authLoading, authUser]);

  // Save settings whenever resources, groups, or project dates change (debounced)
  const saveTimerRef = useRef(null);
  useEffect(() => {
    if (!storageLoaded || viewingVersion || !isOwner) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      const data = {
        resources: resources.map(v => ({
          name: v.name, color: v.color, text: v.text,
          workDays: v.workDays, schedMode: v.schedMode,
          holidays: (v.holidays || []).map(h => h.toISOString()),
          ...(v.milestone ? { milestone: true } : {}),
          ...(v.defaultTaskName ? { defaultTaskName: v.defaultTaskName } : {}),
        })),
        groups: groups.map(g => ({
          id: g.id, address: g.address, abbrev: g.abbrev,
          beds: g.beds, baths: g.baths, tenancyYears: g.tenancyYears,
          tasks: g.tasks.map(t => ({
            start: t.start.toISOString(), dur: t.dur, resource: t.resource,
            scheduling: t.scheduling, autoMode: t.autoMode, baseName: t.baseName,
          })),
        })),
        projectStart: projectStart.toISOString(),
        projectEnd: projectEnd.toISOString(),
        taskTemplate,
      };
      appStorage.set("tt-settings", JSON.stringify(data)).catch(() => {});
    }, 400);
    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
  }, [resources, groups, projectStart, projectEnd, taskTemplate, storageLoaded, viewingVersion, isOwner]);

  const clearSelection = useCallback(() => {
    setSelected(null); setSelectedResource(null); setSelectedProject(false); setSelectedGroup(null);
  }, []);

  // ── Version History ──
  const serializeState = useCallback(() => ({
    groups: JSON.parse(JSON.stringify(groups, (k, v) => v instanceof Date ? v.toISOString() : v)),
    resources: JSON.parse(JSON.stringify(resources, (k, v) => v instanceof Date ? v.toISOString() : v)),
    projectStart: projectStart.toISOString(),
    projectEnd: projectEnd.toISOString(),
    taskTemplate,
  }), [groups, resources, projectStart, projectEnd, taskTemplate]);

  const deserializeState = (data) => {
    const parse = (obj) => JSON.parse(JSON.stringify(obj), (k, v) => {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v);
      return v;
    });
    return {
      groups: parse(data.groups),
      resources: parse(data.resources),
      projectStart: new Date(data.projectStart),
      projectEnd: new Date(data.projectEnd),
      taskTemplate: data.taskTemplate || DEFAULT_TASK_TEMPLATE,
    };
  };

  const loadVersionList = useCallback(async () => {
    try {
      const res = await appStorage.get("tt-versions");
      if (res && res.value) {
        const allVersions = JSON.parse(res.value);
        setVersionList(allVersions.index || []);
        versionSnapsRef.current = allVersions.snaps || {};
      } else {
        setVersionList([]);
      }
    } catch { setVersionList([]); }
  }, []);

  const saveVersion = useCallback((name, opts) => {
    if (viewingVersion || (!isOwner && !(opts && opts.allowNonOwner))) return;
    try {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      let versionName = name;
      const snap = serializeState();

      // Write to in-memory cache immediately
      versionSnapsRef.current[id] = snap;

      // Update UI immediately — name generation uses prev (the real current list)
      setVersionList(prev => {
        // Auto-generate X.Y version name if none provided
        if (!versionName) {
          const today = new Date().toDateString();
          let maxMajor = 0;
          let todayMajor = null;
          let todayMaxMinor = -1;
          prev.forEach(v => {
            const m = v.name && v.name.match(/^Version\s+(\d+)\.(\d+)$/i);
            if (!m) return;
            const major = parseInt(m[1]), minor = parseInt(m[2]);
            if (major > maxMajor) maxMajor = major;
            const vDate = new Date(v.timestamp).toDateString();
            if (vDate === today) {
              todayMajor = major;
              if (minor > todayMaxMinor) todayMaxMinor = minor;
            }
          });
          if (todayMajor !== null) {
            versionName = `Version ${todayMajor}.${todayMaxMinor + 1}`;
          } else {
            versionName = `Version ${maxMajor + 1}.0`;
          }
        }

        const entry = { id, name: versionName, timestamp: new Date().toISOString() };
        const newList = [entry, ...prev].slice(0, 30);
        const keepIds = new Set(newList.map(v => v.id));
        Object.keys(versionSnapsRef.current).forEach(k => { if (!keepIds.has(k)) delete versionSnapsRef.current[k]; });
        (async () => {
          try {
            const allVersions = { index: newList, snaps: { ...versionSnapsRef.current } };
            await appStorage.set("tt-versions", JSON.stringify(allVersions));
          } catch (e) { console.error("Storage write failed:", e); }
        })();
        return newList;
      });
      setDeleteHint("Saved: " + versionName);
      setTimeout(() => setDeleteHint(null), 2000);
      return versionName;
    } catch (e) {
      setDeleteHint("Error: " + (e.message || "unknown"));
      setTimeout(() => setDeleteHint(null), 4000);
      return null;
    }
  }, [serializeState, viewingVersion, isOwner]);

  const getVersionSnap = useCallback(async (id) => {
    // Try in-memory cache first
    if (versionSnapsRef.current[id]) return versionSnapsRef.current[id];
    // Fall back to storage
    try {
      const res = await appStorage.get("tt-versions");
      if (res && res.value) {
        const allVersions = JSON.parse(res.value);
        versionSnapsRef.current = allVersions.snaps || {};
        return versionSnapsRef.current[id] || null;
      }
    } catch {}
    return null;
  }, []);

  const previewVersion = useCallback(async (entry) => {
    const snapData = await getVersionSnap(entry.id);
    if (!snapData) { setDeleteHint("Version data not found"); setTimeout(() => setDeleteHint(null), 3000); return; }
    try {
      const data = deserializeState(snapData);
      // Only stash live state on first preview — clicking between versions preserves the original stash
      if (!viewingVersion) {
        setSavedState({ groups, resources, projectStart, projectEnd, taskTemplate });
      }
      setGroups(data.groups);
      setResources(data.resources);
      setProjectStart(data.projectStart);
      setProjectEnd(data.projectEnd);
      setTaskTemplate(data.taskTemplate);
      setViewingVersion(entry);
      clearSelection();
    } catch (e) { setDeleteHint("Error loading version"); setTimeout(() => setDeleteHint(null), 3000); }
  }, [groups, resources, projectStart, projectEnd, taskTemplate, viewingVersion, clearSelection, getVersionSnap]);

  const exitPreview = useCallback(() => {
    if (!savedState) return;
    setGroups(savedState.groups);
    setResources(savedState.resources);
    setProjectStart(savedState.projectStart);
    setProjectEnd(savedState.projectEnd);
    setTaskTemplate(savedState.taskTemplate);
    setSavedState(null);
    setViewingVersion(null);
  }, [savedState]);

  const restoreVersion = useCallback(async (entry) => {
    if (!isOwner) return;
    const snapData = await getVersionSnap(entry.id);
    if (!snapData) { setDeleteHint("Version data not found"); setTimeout(() => setDeleteHint(null), 3000); return; }
    try {
      const data = deserializeState(snapData);
      setSavedState(null);
      setViewingVersion(null);
      pushUndo();
      setGroups(data.groups);
      setResources(data.resources);
      setProjectStart(data.projectStart);
      setProjectEnd(data.projectEnd);
      setTaskTemplate(data.taskTemplate);
    } catch (e) { setDeleteHint("Error restoring version"); setTimeout(() => setDeleteHint(null), 3000); }
  }, [pushUndo, getVersionSnap, isOwner]);

  const renameVersion = useCallback((id, name) => {
    if (!isOwner) return;
    setVersionList(prev => {
      const newList = prev.map(v => v.id === id ? { ...v, name } : v);
      // Persist in background
      (async () => {
        try {
          const res = await appStorage.get("tt-versions");
          if (res && res.value) {
            const allVersions = JSON.parse(res.value);
            allVersions.index = newList;
            await appStorage.set("tt-versions", JSON.stringify(allVersions));
          }
        } catch {}
      })();
      return newList;
    });
  }, [isOwner]);

  const deleteVersion = useCallback(async (id) => {
    if (!isOwner) return;
    if (viewingVersion && viewingVersion.id === id) exitPreview();
    delete versionSnapsRef.current[id];
    try {
      const res = await appStorage.get("tt-versions");
      if (!res || !res.value) return;
      const allVersions = JSON.parse(res.value);
      allVersions.index = (allVersions.index || []).filter(v => v.id !== id);
      if (allVersions.snaps) delete allVersions.snaps[id];
      await appStorage.set("tt-versions", JSON.stringify(allVersions));
      setVersionList(allVersions.index);
    } catch {}
  }, [viewingVersion, exitPreview, isOwner]);

  // Auto-save version on open (once after storage loads, only if data changed)
  const versionSavedRef = useRef(false);
  const saveVersionRef = useRef(saveVersion);
  saveVersionRef.current = saveVersion;
  useEffect(() => {
    if (storageLoaded && !versionSavedRef.current) {
      versionSavedRef.current = true;
      (async () => {
        await loadVersionList();
        // Delay to let resolveGroup settle, then compare before saving
        setTimeout(async () => {
          // Check if current state differs from most recent version
          const currentSnap = JSON.stringify(serializeState());
          try {
            const res = await appStorage.get("tt-versions");
            if (res && res.value) {
              const allVersions = JSON.parse(res.value);
              const list = allVersions.index || [];
              const snaps = allVersions.snaps || {};
              if (list.length > 0 && snaps[list[0].id]) {
                if (JSON.stringify(snaps[list[0].id]) === currentSnap) {
                  return; // no changes since last version — skip save
                }
              }
            }
          } catch (e) { /* proceed to save if comparison fails */ }
          saveVersionRef.current();
        }, 800);
      })();
    }
  }, [storageLoaded]);

  // ── Report Version ──
  // When a non-owner runs a report, we create one version per page-load to capture
  // the owner's latest changes. Subsequent reports in the same session reuse it.
  const reportVersionRef = useRef(null);
  const saveReportVersion = useCallback(() => {
    if (reportVersionRef.current) return reportVersionRef.current;
    const name = saveVersion(null, { allowNonOwner: true });
    if (name) reportVersionRef.current = name;
    return name;
  }, [saveVersion]);

  const resourceMap = useMemo(() => {
    const m = {};
    resources.forEach(v => { m[v.name] = v; });
    return m;
  }, [resources]);
  const getResource = useCallback((name) => resourceMap[name] || { color: "#ccc", text: "#000", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], milestone: false }, [resourceMap]);

  const updateResource = useCallback((name, patch) => {
    if (!isOwner) return;
    pushUndo(true);
    setResources(prev => prev.map(v => v.name === name ? { ...v, ...patch } : v));
  }, [pushUndo, isOwner]);

  const renameResource = useCallback((oldName, newName) => {
    if (!isOwner) return;
    if (!newName || newName === oldName) return;
    // Check for duplicate names
    if (resources.some(v => v.name === newName)) return;
    pushUndo();
    setResources(prev => prev.map(v => v.name === oldName ? { ...v, name: newName } : v));
    setGroups(prev => prev.map(g => ({
      ...g,
      tasks: g.tasks.map(t => t.resource === oldName ? { ...t, resource: newName } : t),
    })));
    // Update task template so future imports use the new name
    setTaskTemplate(prev => prev.map(t => t.resource === oldName ? { ...t, resource: newName } : t));
    // Update selection to follow the rename
    setSelectedResource(prev => prev === oldName ? newName : prev);
    // Update collapsed keys
    setCollapsed(prev => {
      const oldKey = `res-${oldName}`;
      const newKey = `res-${newName}`;
      if (!(oldKey in prev)) return prev;
      const next = { ...prev };
      next[newKey] = next[oldKey];
      delete next[oldKey];
      return next;
    });
  }, [resources, pushUndo, isOwner]);

  const reorderResource = useCallback((fromName, toName) => {
    if (!fromName || !toName || fromName === toName) return;
    pushUndo();
    setResources(prev => {
      const arr = [...prev];
      const fromIdx = arr.findIndex(v => v.name === fromName);
      const toIdx = arr.findIndex(v => v.name === toName);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const [moved] = arr.splice(fromIdx, 1);
      arr.splice(toIdx > fromIdx ? toIdx - 1 : toIdx, 0, moved);
      return arr;
    });
  }, [pushUndo]);

  const addResource = useCallback(() => {
    pushUndo();
    // Generate unique name
    let name = "New Resource";
    let n = 2;
    while (resources.some(v => v.name === name)) { name = `New Resource ${n}`; n++; }
    const newRes = { name, color: "#AAAAAA", text: "#000", workDays: [1,2,3,4,5], schedMode: "none", holidays: [], defaultTaskName: "" };
    setResources(prev => [...prev, newRes]);
    setSelectedResource(name);
    setSelected(null);
    setSelectedProject(false);
    setSelectedGroup(null);
  }, [resources, pushUndo]);

  const updateGroup = useCallback((gi, patch) => {
    if (!isOwner) return;
    pushUndo(true);
    setGroups(prev => prev.map((g, i) => i === gi ? { ...g, ...patch } : g));
  }, [pushUndo, isOwner]);

  const toggleGlobalHoliday = useCallback((dt, action) => {
    if (!isOwner) return;
    pushUndo();
    const key = dateKey(dt);
    setResources(prev => prev.map(v => {
      const hols = v.holidays || [];
      const has = hols.some(h => dateKey(h) === key);
      if (action === "addAll" && !has) {
        return { ...v, holidays: [...hols, dt] };
      } else if (action === "removeAll" && has) {
        return { ...v, holidays: hols.filter(h => dateKey(h) !== key) };
      }
      return v;
    }));
  }, [pushUndo, isOwner]);

  // Resolve auto-scheduled tasks within a group: ASAP tasks start at end of previous task
  const nextWorkingDay = useCallback((date, resource) => {
    if (resource.milestone) return date;
    if (!resource.workDays || resource.workDays.length === 0) return date;
    const holSet = new Set((resource.holidays || []).map(h => dateKey(h)));
    const d = new Date(date);
    let safety = 400; // prevent infinite loop
    while ((!resource.workDays.includes(d.getDay()) || holSet.has(dateKey(d))) && --safety > 0) {
      d.setDate(d.getDate() + 1);
    }
    return d;
  }, []);

  // Walk backward from deadline by dur working days to find the latest possible start.
  // deadline is exclusive (the day AFTER the task must finish, i.e. the next task's start).
  const latestStartBefore = useCallback((deadline, dur, resource) => {
    if (resource.milestone || dur <= 0) return deadline;
    if (!resource.workDays || resource.workDays.length === 0) return deadline;
    const holSet = new Set((resource.holidays || []).map(h => dateKey(h)));
    const d = new Date(deadline);
    d.setDate(d.getDate() - 1); // step to the last calendar day the task could occupy
    let count = 0;
    let safety = 400;
    // Walk backward counting working days
    while (safety-- > 0) {
      if (resource.workDays.includes(d.getDay()) && !holSet.has(dateKey(d))) {
        count++;
        if (count >= dur) return new Date(d); // this is the start date
      }
      d.setDate(d.getDate() - 1);
    }
    return new Date(deadline); // fallback
  }, []);

  const alapRevertRef = useRef([]); // tracks names of tasks reverted from ALAP → ASAP

  const resolveGroup = useCallback((tasks) => {
    const resolved = [...tasks];
    for (let i = 1; i < resolved.length; i++) {
      const prev = resolved[i - 1];
      const curr = { ...resolved[i] };
      if (curr.scheduling === "auto") {
        let prevEnd;
        const prevRes = getResource(prev.resource);
        if (prevRes.milestone) {
          prevEnd = prev.start;
        } else {
          const pSpan = calendarSpan(prev.start, prev.dur, prevRes.workDays, prevRes.holidays);
          prevEnd = addD(prev.start, pSpan);
        }
        const currRes = getResource(curr.resource);
        // ALAP: only valid if the immediately next task exists and is manual
        const nextTask = i < resolved.length - 1 ? resolved[i + 1] : null;
        const nextIsManual = nextTask && nextTask.scheduling === "manual";

        if (curr.autoMode === "alap" && nextIsManual) {
          // Walk backward from next task's start by curr.dur working days
          const latestStart = latestStartBefore(nextTask.start, curr.dur, currRes);
          // Don't start before previous task ends
          curr.start = latestStart >= prevEnd ? latestStart : nextWorkingDay(prevEnd, currRes);
        } else {
          // If ALAP but constraint not met, revert to ASAP
          if (curr.autoMode === "alap") {
            curr.autoMode = "asap";
            alapRevertRef.current.push(curr.baseName || curr.resource);
          }
          curr.start = nextWorkingDay(prevEnd, currRes);
        }
      }
      resolved[i] = curr;
    }
    return resolved;
  }, [getResource, nextWorkingDay, latestStartBefore]);

  // Resolve all groups on initial load and when resources change
  useEffect(() => {
    setGroups(prev => prev.map(g => ({ ...g, tasks: resolveGroup(g.tasks) })));
  }, [resolveGroup]);

  // Show toast when ALAP tasks are reverted to ASAP
  useEffect(() => {
    if (alapRevertRef.current.length > 0) {
      const names = [...new Set(alapRevertRef.current)];
      alapRevertRef.current = [];
      const msg = names.length === 1
        ? `"${names[0]}" reverted from ALAP to ASAP (next task is not manual)`
        : `${names.length} tasks reverted from ALAP to ASAP (next task is not manual)`;
      setDeleteHint(msg);
      setTimeout(() => setDeleteHint(null), 4000);
    }
  });

  const deleteSelected = useCallback(() => {
    pushUndo();
    if (selectedResource) {
      setResources(prev => prev.filter(v => v.name !== selectedResource));
      // Also remove from task template
      setTaskTemplate(prev => prev.filter(t => t.resource !== selectedResource));
      setSelectedResource(null);
    } else if (selectedGroup !== null) {
      setGroups(prev => prev.filter((_, i) => i !== selectedGroup));
      setSelectedGroup(null);
    } else if (selected) {
      setGroups(prev => prev.map((g, gi) => {
        if (gi !== selected.gi) return g;
        const updated = g.tasks.filter((_, ti) => ti !== selected.ti);
        if (updated.length === 0) return null;
        return { ...g, tasks: resolveGroup(updated) };
      }).filter(Boolean));
      setSelected(null);
    }
  }, [selected, selectedGroup, selectedResource, resolveGroup, pushUndo]);

  const deleteHintTimer = useRef(null);
  const clipboardRef = useRef(null);
  const handleKeyDown = useCallback((e) => {
    const mod = e.metaKey || e.ctrlKey;
    const tag = e.target.tagName;
    const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

    if (mod && e.key === "z" && !e.shiftKey && !inField && isOwner && !viewingVersion) { e.preventDefault(); undo(); }
    if (mod && e.key === "z" && e.shiftKey && !inField && isOwner && !viewingVersion) { e.preventDefault(); redo(); }
    if (mod && e.key === "y" && !inField && isOwner && !viewingVersion) { e.preventDefault(); redo(); }
    if (mod && e.key === "f" && !inField && viewMode !== "resource") { e.preventDefault(); setFindOpen(true); }

    // Copy selected task
    if (mod && e.key === "c" && !inField && selected && isOwner && !viewingVersion) {
      const task = groups[selected.gi]?.tasks[selected.ti];
      if (task) {
        clipboardRef.current = JSON.parse(JSON.stringify(task, (k, v) => v instanceof Date ? v.toISOString() : v));
      }
    }

    // Paste before selected task
    if (mod && e.key === "v" && !inField && clipboardRef.current && selected && isOwner && !viewingVersion) {
      e.preventDefault();
      pushUndo();
      const copied = JSON.parse(JSON.stringify(clipboardRef.current), (k, v) => {
        if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v);
        return v;
      });
      setGroups(prev => prev.map((g, gi) => {
        if (gi !== selected.gi) return g;
        const updated = [...g.tasks];
        updated.splice(selected.ti, 0, { ...copied });
        return { ...g, tasks: resolveGroup(updated) };
      }));
      // Keep selection on the newly inserted task (same index, original shifts down)
    }

    const isDel = e.key === "Delete" || e.key === "Backspace";
    if (isDel) {
      if (inField) return;
      if (!isOwner || viewingVersion) return;
      e.preventDefault();
      if (mod) {
        deleteSelected();
      } else {
        if (selected || selectedGroup !== null || selectedResource) {
          setDeleteHint("Press ⌘ Delete to delete");
          if (deleteHintTimer.current) clearTimeout(deleteHintTimer.current);
          deleteHintTimer.current = setTimeout(() => setDeleteHint(null), 3000);
        }
      }
    }
  }, [undo, redo, deleteSelected, selected, selectedGroup, selectedResource, groups, resolveGroup, pushUndo, isOwner, viewMode]);

  // ── Task Template ──
  // The template is stored as state (initialized from DEFAULT_TASK_TEMPLATE) so that
  // resource renames automatically cascade into it. See DEFAULT_TASK_TEMPLATE above
  // for the data structure and how to customize it.
  const handleImport = useCallback((importedRows) => {
    pushUndo();
    // Build lookup for resource defaultTaskName
    const resNameMap = {};
    resources.forEach(v => { resNameMap[v.name] = v.defaultTaskName || v.name; });
    const maxId = groups.reduce((mx, g) => Math.max(mx, g.id), 0);
    const newGroups = importedRows.map((r, i) => {
      const tasks = taskTemplate
        .filter(tmpl => !tmpl.condition || r[tmpl.condition])
        .map(tmpl => ({
          baseName: resNameMap[tmpl.resource] || tmpl.resource,
          resource: tmpl.resource,
          start: tmpl.useEndDate ? r.endOfTurn : r.startOfTurn,
          dur: tmpl.dur,
          type: "task",
          scheduling: tmpl.scheduling || "auto",
          autoMode: tmpl.autoMode || "asap",
        }));
      return {
        id: maxId + i + 1,
        address: r.address,
        abbrev: r.abbrev,
        beds: r.beds,
        baths: r.baths,
        tenancyYears: r.tenancyYears || 1,
        tasks: resolveGroup(tasks),
      };
    });
    setGroups(prev => [...prev, ...newGroups]);
    setShowImport(false);
  }, [groups, resources, resolveGroup, pushUndo, taskTemplate]);

  const expandAll = useCallback(() => setCollapsed({}), []);
  const collapseAll = useCallback(() => {
    const c = {};
    if (viewMode === "gantt") {
      groups.forEach(g => { c[g.id] = true; });
    } else if (viewMode === "resource") {
      resources.forEach(v => { c[`res-${v.name}`] = true; });
    } else {
      groups.forEach(g => { c[g.id] = true; });
      resources.forEach(v => { c[`res-${v.name}`] = true; });
    }
    setCollapsed(c);
  }, [groups, resources, viewMode]);

  const sortGroupsByDate = useCallback(() => {
    pushUndo();
    setGroups(prev => [...prev].sort((a, b) => {
      const aStart = a.tasks[0]?.start;
      const bStart = b.tasks[0]?.start;
      if (!aStart || !bStart) return 0;
      return aStart - bStart;
    }));
  }, [pushUndo]);

  const reorderGroup = useCallback((fromGi, toGi) => {
    if (fromGi === toGi || fromGi == null || toGi == null) return;
    pushUndo();
    setGroups(prev => {
      const arr = [...prev];
      const [moved] = arr.splice(fromGi, 1);
      arr.splice(toGi > fromGi ? toGi - 1 : toGi, 0, moved);
      return arr;
    });
    setSelectedGroup(prev => {
      if (prev === null) return null;
      if (prev === fromGi) return toGi > fromGi ? toGi - 1 : toGi;
      if (fromGi < prev && toGi > prev) return prev - 1;
      if (fromGi > prev && toGi <= prev) return prev + 1;
      return prev;
    });
  }, [pushUndo]);

  const reorderTask = useCallback((fromGi, fromTi, toGi, toTi) => {
    if (fromGi == null || fromTi == null || toGi == null || toTi == null) return;
    if (fromGi === toGi && fromTi === toTi) return;
    pushUndo();

    setGroups(prev => {
      const arr = prev.map(g => ({ ...g, tasks: [...g.tasks] }));
      // Extract the task from source group
      const [task] = arr[fromGi].tasks.splice(fromTi, 1);
      // Insert into target group
      const insertIdx = fromGi === toGi && toTi > fromTi ? toTi - 1 : toTi;
      arr[toGi].tasks.splice(insertIdx, 0, task);
      // Re-resolve both groups
      arr[fromGi].tasks = resolveGroup(arr[fromGi].tasks);
      if (fromGi !== toGi) {
        arr[toGi].tasks = resolveGroup(arr[toGi].tasks);
      }
      // Remove source group if it became empty
      return arr.filter(g => g.tasks.length > 0);
    });
    // Update selection to follow the moved task
    const newTi = fromGi === toGi && toTi > fromTi ? toTi - 1 : toTi;
    setSelected({ gi: toGi, ti: newTi });
    setSelectedGroup(null);
  }, [resolveGroup, pushUndo]);

  const selectedTask = selected ? groups[selected.gi]?.tasks[selected.ti] : null;

  const applySchedulingRule = useCallback((resourceName, mode) => {
    if (!isOwner) return;
    pushUndo();
    setGroups(prev => prev.map(g => {
      const updated = g.tasks.map(t => {
        if (t.resource !== resourceName) return t;
        return { ...t, scheduling: mode };
      });
      return { ...g, tasks: resolveGroup(updated) };
    }));
  }, [resolveGroup, pushUndo, isOwner]);

  const updateTask = useCallback((gi, ti, patch) => {
    if (!isOwner) return;
    pushUndo(true);
    setGroups(prev => prev.map((g, gIdx) => {
      if (gIdx !== gi) return g;
      const updated = g.tasks.map((t, tIdx) => {
        if (tIdx !== ti) return t;
        return { ...t, ...patch };
      });
      return { ...g, tasks: resolveGroup(updated) };
    }));
  }, [resolveGroup, pushUndo, isOwner]);

  const { rangeStart, totalDays } = useMemo(() => {
    let minD = null, maxD = null;
    groups.forEach(g => g.tasks.forEach(t => {
      if (!t.start) return;
      const v = getResource(t.resource);
      const span = t.resource ? calendarSpan(t.start, t.dur, v.workDays, v.holidays) : (t.dur || 1);
      const e = addD(t.start, span);
      if (!minD || t.start < minD) minD = t.start;
      if (!maxD || e > maxD) maxD = e;
    }));
    if (!minD || !maxD) {
      // No tasks — show a default range around project dates
      const rs = getSunday(addD(projectStart, -3));
      return { rangeStart: rs, totalDays: diffD(rs, addD(projectEnd, 7)) };
    }
    const rs = addD(getSunday(addD(minD, -3)), 0);
    const re = addD(maxD, 7);
    return { rangeStart: rs, totalDays: diffD(rs, re) };
  }, [groups, projectStart, projectEnd]);

  const groupSpans = useMemo(() => {
    const spans = {};
    groups.forEach(g => {
      let minS = null, maxE = null;
      g.tasks.forEach(t => {
        if (!t.start) return;
        const v = getResource(t.resource);
        if (v.milestone) {
          if (!minS || t.start < minS) minS = t.start;
          return;
        }
        const span = calendarSpan(t.start, t.dur, v.workDays, v.holidays);
        const e = addD(t.start, span);
        if (!minS || t.start < minS) minS = t.start;
        if (!maxE || e > maxE) maxE = e;
      });
      spans[g.id] = { start: minS, end: maxE };
    });
    return spans;
  }, [groups]);

  // Pre-compute per-day holiday counts across all resources (used by Gantt shading)
  const ganttHolidayCounts = useMemo(() => {
    const counts = {};
    resources.forEach(v => {
      (v.holidays || []).forEach(hol => {
        const k = dateKey(hol);
        counts[k] = (counts[k] || 0) + 1;
      });
    });
    return counts;
  }, [resources]);

  const rows = useMemo(() => {
    const r = [];
    groups.forEach((g, gi) => {
      r.push({ type: "group", group: g, index: gi });
      if (!collapsed[g.id]) {
        g.tasks.forEach((t, ti) => {
          r.push({ type: "task", task: t, group: g, groupIndex: gi, taskIndex: ti });
        });
      }
    });
    return r;
  }, [groups, collapsed]);

  // Resource view: group tasks by resource
  const resourceRows = useMemo(() => {
    const r = [];
    const resCollapsed = collapsed;
    resources.forEach((v) => {
      // Collect all tasks assigned to this resource
      const tasks = [];
      groups.forEach((g, gi) => {
        g.tasks.forEach((t, ti) => {
          if (t.resource === v.name) {
            tasks.push({ task: t, group: g, groupIndex: gi, taskIndex: ti });
          }
        });
      });
      r.push({ type: "resGroup", resource: v, taskCount: tasks.length });
      if (!resCollapsed[`res-${v.name}`]) {
        tasks.forEach(t => r.push({ type: "resTask", ...t, resource: v }));
      }
    });
    return r;
  }, [groups, collapsed, resources]);

  const activeRows = viewMode === "gantt" ? rows : resourceRows;

  const days = useMemo(() => {
    const arr = [];
    for (let i = 0; i < totalDays; i++) {
      const dt = addD(rangeStart, i);
      arr.push({ date: dt, x: i * dayW, weekend: dt.getDay() === 0 || dt.getDay() === 6 });
    }
    return arr;
  }, [rangeStart, totalDays, dayW]);

  const todayKey = dateKey(new Date());

  const weeks = useMemo(() => {
    const w = [];
    let i = 0;
    while (i < days.length) {
      const sun = getSunday(days[i].date);
      const sat = addD(sun, 6);
      const startI = i;
      while (i < days.length && days[i].date <= sat) i++;
      w.push({
        label: `${monAbbr[sun.getMonth()]} ${sun.getDate()} – ${monAbbr[sat.getMonth()]} ${sat.getDate()}`,
        x: startI * dayW, width: (i - startI) * dayW,
      });
    }
    return w;
  }, [days, dayW]);

  const scrollingRef = useRef(null); // prevents scroll sync loops
  const handleGanttScroll = useCallback(() => {
    if (!ganttRef.current || scrollingRef.current === "res") return;
    scrollingRef.current = "gantt";
    const { scrollTop, scrollLeft } = ganttRef.current;
    if (outlineRef.current) outlineRef.current.scrollTop = scrollTop;
    if (headerRef.current) headerRef.current.scrollLeft = scrollLeft;
    if (ganttRef2.current) ganttRef2.current.scrollLeft = scrollLeft;
    requestAnimationFrame(() => { scrollingRef.current = null; });
  }, []);

  const handleResourceScroll = useCallback(() => {
    if (!ganttRef2.current || scrollingRef.current === "gantt") return;
    scrollingRef.current = "res";
    const { scrollTop, scrollLeft } = ganttRef2.current;
    if (outlineRef2.current) outlineRef2.current.scrollTop = scrollTop;
    if (headerRef.current) headerRef.current.scrollLeft = scrollLeft;
    if (ganttRef.current) ganttRef.current.scrollLeft = scrollLeft;
    requestAnimationFrame(() => { scrollingRef.current = null; });
  }, []);

  const toggleGroup = (id) => setCollapsed(c => ({ ...c, [id]: !c[id] }));
  const barX = (date) => diffD(rangeStart, date) * dayW;

  // ── Find (Cmd+F): matches group address/abbrev only, never task names ──
  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!q) return [];
    return groups.map((g, i) => ({ g, index: i }))
      .filter(({ g }) => `${g.address} ${g.abbrev || ""}`.toLowerCase().includes(q));
  }, [groups, findQuery]);

  const findCycleRef = useRef(0);
  const jumpToFind = useCallback(() => {
    if (findMatches.length === 0) return;
    const m = findMatches[findCycleRef.current % findMatches.length];
    findCycleRef.current += 1;
    setSelectedGroup(m.index); setSelected(null); setSelectedResource(null); setSelectedProject(false);
    const rowIdx = rows.findIndex(r => r.type === "group" && r.index === m.index);
    const span = groupSpans[m.g.id];
    if (ganttRef.current) {
      if (rowIdx >= 0) ganttRef.current.scrollTop = Math.max(0, rowIdx * ROW_H - 8);
      if (span && span.start) ganttRef.current.scrollLeft = Math.max(0, barX(span.start) - dayW);
    }
  }, [findMatches, rows, groupSpans, dayW, rangeStart]);

  // ── Jump view to today (Today button + clicking the today header cell) ──
  const jumpToToday = useCallback(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dayIdx = diffD(rangeStart, today);
    if (dayIdx < 0 || dayIdx >= totalDays) return;
    const taskOverlaps = (t) => {
      if (!t || !t.start) return false;
      const v = getResource(t.resource);
      if (v.milestone) return dateKey(t.start) === dateKey(today);
      const span = calendarSpan(t.start, t.dur, v.workDays, v.holidays);
      return t.start <= today && today < addD(t.start, span);
    };
    const rowOverlaps = (row) => {
      if (row.type === "group") {
        const span = groupSpans[row.group.id];
        return !!(span && span.start && span.start <= today && today < span.end);
      }
      if (row.type === "resGroup") return false;
      return taskOverlaps(row.task);
    };
    const applyPane = (ref, rowsData, offsetRows) => {
      if (!ref.current) return;
      ref.current.scrollLeft = dayIdx * dayW;
      let idx = rowsData.findIndex(rowOverlaps);
      if (idx > 0 && (rowsData[idx - 1].type === "group" || rowsData[idx - 1].type === "resGroup")) idx -= 1;
      if (idx >= 0) ref.current.scrollTop = (idx + offsetRows) * ROW_H;
    };
    if (viewMode === "split") {
      applyPane(ganttRef, rows, 0);
      applyPane(ganttRef2, resourceRows, 1);
    } else if (viewMode === "resource") {
      applyPane(ganttRef, resourceRows, 1);
    } else {
      applyPane(ganttRef, rows, 0);
    }
  }, [rangeStart, totalDays, dayW, viewMode, rows, resourceRows, groupSpans, getResource]);

  // ── Drag ──
  const lastDragValRef = useRef(null); // tracks last applied drag value to skip redundant updates
  const dragPushedUndoRef = useRef(false); // defer pushUndo until an actual change occurs
  const handleMouseMove = useCallback((e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startMouseX;
    if (drag.mode === "move") {
      const newX = snapToDay(drag.origX + dx);
      const dayOffset = Math.round(newX / dayW) - Math.round(drag.origX / dayW);
      if (dayOffset === lastDragValRef.current || dayOffset === 0) return;
      if (!dragPushedUndoRef.current) { pushUndo(); dragPushedUndoRef.current = true; }
      lastDragValRef.current = dayOffset;
      const newStart = addD(drag.origStart, dayOffset);
      setGroups(prev => prev.map((g, gi) => {
        if (gi !== drag.gi) return g;
        const updated = g.tasks.map((t, ti) => {
          if (ti !== drag.ti) return t;
          return { ...t, start: newStart, scheduling: "manual" };
        });
        return { ...g, tasks: resolveGroup(updated) };
      }));
    } else if (drag.mode === "resize") {
      const newCalW = Math.max(dayW, snapToDay(drag.origCalW + dx) || dayW);
      const calDays = Math.max(1, Math.round(newCalW / dayW));
      if (calDays === lastDragValRef.current) return;
      if (!dragPushedUndoRef.current) { pushUndo(); dragPushedUndoRef.current = true; }
      lastDragValRef.current = calDays;
      // Convert calendar days back to working days for this resource
      const task = groups[drag.gi].tasks[drag.ti];
      const resource = getResource(task.resource);
      const holSet = new Set((resource.holidays || []).map(h => dateKey(h)));
      let working = 0;
      const d = new Date(drag.origStart);
      for (let i = 0; i < calDays; i++) {
        if (resource.workDays.includes(d.getDay()) && !holSet.has(dateKey(d))) working++;
        d.setDate(d.getDate() + 1);
      }
      working = Math.max(1, working);
      setGroups(prev => prev.map((g, gi) => {
        if (gi !== drag.gi) return g;
        const updated = g.tasks.map((t, ti) => {
          if (ti !== drag.ti) return t;
          return { ...t, dur: working };
        });
        return { ...g, tasks: resolveGroup(updated) };
      }));
    }
  }, [drag, groups, resolveGroup, pushUndo]);

  const handleMouseUp = useCallback(() => {
    setDrag(null);
  }, []);

  useEffect(() => {
    if (drag) {
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
      return () => { window.removeEventListener("mousemove", handleMouseMove); window.removeEventListener("mouseup", handleMouseUp); };
    }
  }, [drag, handleMouseMove, handleMouseUp]);

  const startDrag = (e, gi, ti, mode) => {
    if (!isOwner || viewingVersion) return;
    e.stopPropagation();
    lastDragValRef.current = null;
    dragPushedUndoRef.current = false;
    const t = groups[gi].tasks[ti];
    const v = getResource(t.resource);
    const calW = calendarSpan(t.start, t.dur, v.workDays, v.holidays) * dayW;
    // Initialize lastDragVal to starting value so no-change drags are ignored
    if (mode === "resize") lastDragValRef.current = Math.max(1, Math.round(calW / dayW));
    setDrag({ mode, gi, ti, startMouseX: e.clientX, origX: barX(t.start), origCalW: calW, origStart: t.start });
    setSelected({ gi, ti });
    setSelectedProject(false); setSelectedGroup(null);
    setSelectedResource(null);
  };

  // ── Split divider drag ──
  const splitContainerRef = useRef(null);
  useEffect(() => {
    if (!splitDrag) return;
    const onMove = (e) => {
      if (!splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      const ratio = Math.max(0.15, Math.min(0.85, (e.clientY - rect.top) / rect.height));
      setSplitRatio(ratio);
    };
    const onTouchMove = (e) => { if (e.touches && e.touches[0]) onMove(e.touches[0]); };
    const onUp = () => setSplitDrag(null);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onTouchMove);
    window.addEventListener("touchend", onUp);
    window.addEventListener("touchcancel", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onTouchMove); window.removeEventListener("touchend", onUp); window.removeEventListener("touchcancel", onUp);
    };
  }, [splitDrag]);

  const totalHeight = (activeRows.length + (viewMode === "resource" ? 1 : 0)) * ROW_H;
  const ganttHeight = rows.length * ROW_H;
  const resourceHeight = (resourceRows.length + 1) * ROW_H; // +1 for Project row
  const chartW = totalDays * dayW;

  // Split-view refs
  const ganttRef2 = useRef(null); // resource chart body in split mode
  const outlineRef2 = useRef(null); // resource outline in split mode
  const selectionSourceRef = useRef(null); // "gantt" or "resource" — which panel was clicked

  // ── Split-view cross-scroll: selecting a task scrolls the OTHER panel to it ──
  useEffect(() => {
    if (viewMode !== "split" || !selected) return;
    const { gi, ti } = selected;
    const task = groups[gi]?.tasks[ti];
    if (!task) return;
    const source = selectionSourceRef.current; // "gantt" | "resource" | null

    // Auto-expand collapsed groups in the opposite panel
    const resKey = `res-${task.resource}`;
    const group = groups[gi];
    let needsExpand = false;
    const expandPatch = {};
    if (source !== "resource" && collapsed[resKey]) {
      expandPatch[resKey] = false;
      needsExpand = true;
    }
    if (source !== "gantt" && group && collapsed[group.id]) {
      expandPatch[group.id] = false;
      needsExpand = true;
    }
    if (needsExpand) {
      setCollapsed(c => ({ ...c, ...expandPatch }));
      return; // will re-run after rows/resourceRows update
    }

    // Defer scroll to after React commits, so selection highlight is stable
    const timer = setTimeout(() => {
      // Scroll Resource panel (only if click came from Gantt or unknown)
      if (source !== "resource") {
        let resRowIndex = -1;
        for (let i = 0; i < resourceRows.length; i++) {
          const row = resourceRows[i];
          if (row.type === "resTask" && row.groupIndex === gi && row.taskIndex === ti) {
            resRowIndex = i;
            break;
          }
        }
        if (resRowIndex >= 0) {
          const targetY = (resRowIndex + 1) * ROW_H;
          if (ganttRef2.current) {
            const panelH = ganttRef2.current.clientHeight;
            ganttRef2.current.scrollTop = Math.max(0, targetY - panelH / 3);
          }
          if (outlineRef2.current) {
            const panelH = outlineRef2.current.clientHeight;
            outlineRef2.current.scrollTop = Math.max(0, targetY - panelH / 3);
          }
        }
      }

      // Scroll Gantt panel (only if click came from Resource or unknown)
      if (source !== "gantt") {
        let ganttRowIndex = -1;
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          if (row.type === "task" && row.groupIndex === gi && row.taskIndex === ti) {
            ganttRowIndex = i;
            break;
          }
        }
        if (ganttRowIndex >= 0) {
          const targetY = ganttRowIndex * ROW_H;
          if (ganttRef.current) {
            const panelH = ganttRef.current.clientHeight;
            ganttRef.current.scrollTop = Math.max(0, targetY - panelH / 3);
          }
          if (outlineRef.current) {
            const panelH = outlineRef.current.clientHeight;
            outlineRef.current.scrollTop = Math.max(0, targetY - panelH / 3);
          }
        }
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [selected, viewMode, resourceRows, rows, groups, collapsed]);

  // ── Horizontal scroll-into-view on selection ──
  useEffect(() => {
    const scrollBarIntoView = (ref, x) => {
      if (!ref.current) return;
      const sl = ref.current.scrollLeft;
      const cw = ref.current.clientWidth;
      if (x < sl || x > sl + cw - 50) {
        ref.current.scrollLeft = Math.max(0, x - cw / 4);
      }
    };
    const timer = setTimeout(() => {
      if (selected) {
        const task = groups[selected.gi]?.tasks[selected.ti];
        if (task) {
          const x = barX(task.start);
          scrollBarIntoView(ganttRef, x);
          if (viewMode === "split") scrollBarIntoView(ganttRef2, x);
          if (headerRef.current) headerRef.current.scrollLeft = ganttRef.current?.scrollLeft || 0;
        }
      } else if (selectedGroup !== null) {
        const g = groups[selectedGroup];
        if (g && g.tasks.length > 0) {
          const earliest = g.tasks.reduce((min, t) => t.start < min ? t.start : min, g.tasks[0].start);
          const x = barX(earliest);
          scrollBarIntoView(ganttRef, x);
          if (headerRef.current) headerRef.current.scrollLeft = ganttRef.current?.scrollLeft || 0;
        }
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [selected, selectedGroup, groups, viewMode, dayW]);

  // ── Render helpers (used by both single and split views) ──
  const renderTimelineHeader = (ref) => (
    <div style={{ width: chartW, position: "relative" }}>
      <div style={{ height: WEEK_HEADER_H, position: "relative", borderBottom: "1px solid #ddd" }}>
        {weeks.map((w, i) => (
          <div key={i} style={{ position: "absolute", left: w.x, width: w.width, height: WEEK_HEADER_H, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, color: "#666", fontWeight: 500, borderRight: "1px solid #ccc", boxSizing: "border-box" }}>{w.label}</div>
        ))}
      </div>
      <div style={{ height: DAY_HEADER_H, position: "relative" }}>
        {days.map((d, i) => (
          <div key={i} onClick={dateKey(d.date) === todayKey ? jumpToToday : undefined} title={dateKey(d.date) === todayKey ? "Jump to today" : undefined} style={{ position: "absolute", left: d.x, width: dayW, height: DAY_HEADER_H, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: dateKey(d.date) === todayKey ? "#3a6ea5" : d.weekend ? "#aaa" : "#666", fontWeight: dateKey(d.date) === todayKey ? 600 : 400, cursor: dateKey(d.date) === todayKey ? "pointer" : "default", borderRight: "1px solid #e8e8e8", boxSizing: "border-box", background: dateKey(d.date) === todayKey ? "#ddebf7" : d.weekend ? "#f4f4f4" : "transparent" }}>
            {dayAbbr[d.date.getDay()]} {d.date.getDate()}
          </div>
        ))}
      </div>
    </div>
  );

  const renderGanttShading = (h) => (
    <>
      {days.filter(d => d.weekend).map((d, i) => (
        <div key={`we-${i}`} data-bg="1" style={{ position: "absolute", left: d.x, top: 0, width: dayW, height: h, background: "#f6f6f6", zIndex: 0 }} />
      ))}
      {days.map((d, i) => {
        const count = ganttHolidayCounts[dateKey(d.date)] || 0;
        if (count === 0) return null;
        const isFull = count === resources.length;
        return (
          <div key={`gh-${i}`} data-bg="1" style={{ position: "absolute", left: d.x, top: 0, width: dayW, height: h, background: isFull ? "rgba(224, 96, 96, 0.12)" : "repeating-linear-gradient(45deg, rgba(224,96,96,0.1), rgba(224,96,96,0.1) 3px, rgba(224,96,96,0.03) 3px, rgba(224,96,96,0.03) 6px)", zIndex: 0 }} />
        );
      }).filter(Boolean)}
      {days.filter(d => dateKey(d.date) === todayKey).map((d) => (
        <div key="today" data-bg="1" style={{ position: "absolute", left: d.x, top: 0, width: dayW, height: h, background: "rgba(91, 155, 213, 0.14)", zIndex: 0 }} />
      ))}
    </>
  );

  const renderResourceShading = (h, rowsData) => {
    const bands = [];
    let ri = 0;
    for (const row of rowsData) {
      if (row.type === "resGroup") {
        const resource = row.resource;
        const startRi = ri;
        let count = 1;
        const key = `res-${resource.name}`;
        if (!collapsed[key]) {
          let j = rowsData.indexOf(row) + 1;
          while (j < rowsData.length && rowsData[j].type === "resTask") { count++; j++; }
        }
        const topPx = (startRi + 1) * ROW_H;
        const hPx = count * ROW_H;
        const holSet = new Set((resource.holidays || []).map(hol => dateKey(hol)));
        days.forEach((d, di) => {
          const isOff = !resource.workDays.includes(d.date.getDay());
          const isHol = holSet.has(dateKey(d.date));
          if (isOff || isHol) {
            bands.push(
              <div key={`rs-${resource.name}-${di}`} data-bg="1" style={{ position: "absolute", left: d.x, top: topPx, width: dayW, height: hPx, background: isHol && !isOff ? "#fef0f0" : "#f0f0f0", zIndex: 0 }} />
            );
          }
        });
        ri += count;
      }
    }
    const todayDay = days.find(d => dateKey(d.date) === todayKey);
    if (todayDay) {
      bands.push(
        <div key="today" data-bg="1" style={{ position: "absolute", left: todayDay.x, top: 0, width: dayW, height: h, background: "rgba(91, 155, 213, 0.14)", zIndex: 0 }} />
      );
    }
    return bands;
  };

  const renderGanttBars = (rowsData) => rowsData.map((row, ri) => {
    const y = ri * ROW_H;
    if (row.type === "group") {
      const span = groupSpans[row.group.id];
      if (!span || !span.start) return null;
      const x = barX(span.start);
      const w = diffD(span.start, span.end) * dayW;
      return <GroupBar key={`gb-${row.group.id}`} x={x} w={w} rowY={y} label={groupName(row.group)}
        onClick={() => { setSelectedGroup(row.index); setSelected(null); setSelectedResource(null); setSelectedProject(false); }} />;
    }
    const { task: t, groupIndex: gi, taskIndex: ti } = row;
    if (!t.start) return null;
    const resource = getResource(t.resource);
    if (resource.milestone) {
      const x = barX(t.start);
      return (
        <div key={`ms-${ri}`} style={{ position: "absolute", left: 0, top: y, width: chartW, height: ROW_H, zIndex: 3, pointerEvents: "none" }}>
          <div style={{ position: "absolute", right: chartW - x + 8, top: 0, height: ROW_H, display: "flex", alignItems: "center", justifyContent: "flex-end", fontSize: 11, color: "#555", whiteSpace: "nowrap" }}>{t.resource}</div>
          <div style={{ position: "absolute", left: x - 5, top: ROW_H / 2 - 5, width: 10, height: 10, background: resource.color, transform: "rotate(45deg)", borderRadius: 1, cursor: "pointer", pointerEvents: "auto" }} onClick={() => setSelected({ gi, ti })} />
        </div>
      );
    }
    const calSpan = calendarSpan(t.start, t.dur, resource.workDays, resource.holidays);
    const x = barX(t.start);
    const w = Math.max(calSpan * dayW, dayW);
    const barKey = `${gi}-${ti}`;
    const isHov = hoveredBar === barKey;
    const isSel = selected && selected.gi === gi && selected.ti === ti;
    return (
      <div key={`tb-${ri}`} style={{ position: "absolute", left: 0, top: y, width: chartW, height: ROW_H, zIndex: 2, pointerEvents: "none" }}>
        <div style={{ position: "absolute", right: chartW - x + 4, top: 0, height: ROW_H, display: "flex", alignItems: "center", justifyContent: "flex-end", fontSize: 11, color: "#555", whiteSpace: "nowrap" }}>{t.resource}</div>
        <div style={{ pointerEvents: "auto" }}>
          <TaskBar x={x} w={w} y={5} h={ROW_H - 10} color={resource.color} isAuto={t.scheduling === "auto"} isHovered={isHov} isSelected={isSel} startDate={t.start} calSpan={calSpan} resourceWorkDays={resource.workDays} resourceHolidays={resource.holidays} dayW={dayW} onHoverChange={(v) => setHoveredBar(v ? barKey : null)} onDragStart={(e) => startDrag(e, gi, ti, "move")} onResizeStart={(e) => startDrag(e, gi, ti, "resize")} onClick={(e) => { e.stopPropagation(); setSelected({ gi, ti }); }} />
        </div>
        <div style={{ position: "absolute", left: x + w + 4, top: 0, height: ROW_H, display: "flex", alignItems: "center", fontSize: 10, color: "#777", whiteSpace: "nowrap" }}>{`${t.dur}d`}</div>
      </div>
    );
  });

  const renderResourceBars = (rowsData) => rowsData.map((row, ri) => {
    const y = (ri + 1) * ROW_H;
    if (row.type === "resGroup") return null;
    const { task: t, groupIndex: gi, taskIndex: ti, resource: v } = row;
    if (!t.start) return null;
    const resource = v || getResource(t.resource);
    if (resource.milestone) {
      const x = barX(t.start);
      return (
        <div key={`rms-${ri}`} style={{ position: "absolute", left: 0, top: y, width: chartW, height: ROW_H, zIndex: 3, pointerEvents: "none" }}>
          <div style={{ position: "absolute", right: chartW - x + 8, top: 0, height: ROW_H, display: "flex", alignItems: "center", justifyContent: "flex-end", fontSize: 11, color: "#555", fontWeight: 500, whiteSpace: "nowrap" }}>{taskName(t, groups[gi])}</div>
          <div style={{ position: "absolute", left: x - 5, top: ROW_H / 2 - 5, width: 10, height: 10, background: resource.color, transform: "rotate(45deg)", borderRadius: 1, cursor: "pointer", pointerEvents: "auto" }} onClick={() => { setSelected({ gi, ti }); setSelectedProject(false); setSelectedGroup(null); setSelectedResource(null); }} />
        </div>
      );
    }
    const calSpan = calendarSpan(t.start, t.dur, resource.workDays, resource.holidays);
    const x = barX(t.start);
    const w = Math.max(calSpan * dayW, dayW);
    const barKey = `r-${gi}-${ti}`;
    const isHov = hoveredBar === barKey;
    const isSel = selected && selected.gi === gi && selected.ti === ti;
    return (
      <div key={`rtb-${ri}`} style={{ position: "absolute", left: 0, top: y, width: chartW, height: ROW_H, zIndex: 2, pointerEvents: "none" }}>
        <div style={{ position: "absolute", right: chartW - x + 4, top: 0, height: ROW_H, display: "flex", alignItems: "center", justifyContent: "flex-end", fontSize: 10, color: "#555", whiteSpace: "nowrap" }}>{taskName(t, groups[gi])}</div>
        <div style={{ pointerEvents: "auto" }}>
          <TaskBar x={x} w={w} y={5} h={ROW_H - 10} color={resource.color} isAuto={t.scheduling === "auto"} isHovered={isHov} isSelected={isSel} startDate={t.start} calSpan={calSpan} resourceWorkDays={resource.workDays} resourceHolidays={resource.holidays} dayW={dayW} onHoverChange={(v) => setHoveredBar(v ? barKey : null)} onDragStart={(e) => startDrag(e, gi, ti, "move")} onResizeStart={(e) => startDrag(e, gi, ti, "resize")} onClick={(e) => { e.stopPropagation(); setSelected({ gi, ti }); setSelectedProject(false); setSelectedGroup(null); setSelectedResource(null); }} />
        </div>
      </div>
    );
  });

  const renderGanttOutline = () => (
    rows.map((row, ri) => {
      if (row.type === "group") {
        const g = row.group;
        const isGrpSel = selectedGroup === row.index;
        const isDragOver = dragOverGi === row.index && dragReorderGi !== null && dragReorderGi !== row.index;
        const isTaskDragOver = dragTaskSource && dragTaskTarget && dragTaskTarget.gi === row.index && dragTaskTarget.ti === -1;
        return (
          <div key={`g-${g.id}`}
            draggable={!!isOwner && !viewingVersion}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDragReorderGi(row.index); setDragTaskSource(null); }}
            onDragOver={(e) => {
              e.preventDefault(); e.dataTransfer.dropEffect = "move";
              if (dragReorderGi !== null) setDragOverGi(row.index);
              else if (dragTaskSource) setDragTaskTarget({ gi: row.index, ti: collapsed[g.id] ? groups[row.index].tasks.length : 0 });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragReorderGi !== null) { reorderGroup(dragReorderGi, row.index); setDragReorderGi(null); setDragOverGi(null); }
              else if (dragTaskSource) { reorderTask(dragTaskSource.gi, dragTaskSource.ti, row.index, collapsed[g.id] ? groups[row.index].tasks.length : 0); setDragTaskSource(null); setDragTaskTarget(null); }
            }}
            onDragEnd={() => { setDragReorderGi(null); setDragOverGi(null); setDragTaskSource(null); setDragTaskTarget(null); }}
            style={{ height: ROW_H, display: "flex", alignItems: "center", padding: "0 6px", cursor: "grab", fontWeight: 600, fontSize: 12, userSelect: "none", background: isGrpSel ? "#e8f0fc" : dragReorderGi === row.index ? "#f0f0f0" : "#fff", borderTop: isDragOver ? "2px solid #2060c0" : "2px solid transparent", borderBottom: isTaskDragOver ? "2px solid #2060c0" : "2px solid transparent", boxSizing: "border-box" }}
            onClick={() => { setSelectedGroup(row.index); setSelected(null); setSelectedResource(null); setSelectedProject(false); }}
            onDoubleClick={() => toggleGroup(g.id)}>
            <span style={{ fontSize: 11, color: "#bbb", marginRight: 4, cursor: "grab", flexShrink: 0 }}>≡</span>
            <span style={{ width: 16, fontSize: 10, color: "#888", flexShrink: 0 }} onClick={(e) => { e.stopPropagation(); toggleGroup(g.id); }}>
              {collapsed[g.id] ? "▶" : "▼"}
            </span>
            <span>{row.index + 1})  {groupName(g)}</span>
          </div>
        );
      }
      const { task: t, groupIndex: gi, taskIndex: ti } = row;
      const isSel = selected && selected.gi === gi && selected.ti === ti;
      const isTaskTarget = dragTaskSource && dragTaskTarget && dragTaskTarget.gi === gi && dragTaskTarget.ti === ti && !(dragTaskSource.gi === gi && dragTaskSource.ti === ti);
      return (
        <div key={`t-${gi}-${ti}`}
          draggable={!!isOwner && !viewingVersion}
          onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDragTaskSource({ gi, ti }); setDragReorderGi(null); }}
          onDragOver={(e) => {
            e.preventDefault(); e.dataTransfer.dropEffect = "move";
            if (dragTaskSource) setDragTaskTarget({ gi, ti });
            else if (dragReorderGi !== null) setDragOverGi(gi);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragTaskSource) { reorderTask(dragTaskSource.gi, dragTaskSource.ti, gi, ti); setDragTaskSource(null); setDragTaskTarget(null); }
          }}
          onDragEnd={() => { setDragTaskSource(null); setDragTaskTarget(null); }}
          style={{ height: ROW_H, display: "flex", alignItems: "center", paddingLeft: 28, background: (dragTaskSource && dragTaskSource.gi === gi && dragTaskSource.ti === ti) ? "#f0f0f0" : isSel ? "#e8f0fc" : "#fff", fontSize: 11.5, color: "#444", cursor: "grab", borderTop: isTaskTarget ? "2px solid #2060c0" : "2px solid transparent", boxSizing: "border-box" }}
          onClick={() => { setSelected({ gi, ti }); setSelectedGroup(null); }}>
          <span style={{ color: "#aaa", marginRight: 4, fontSize: 10 }}>•</span>
          <span>{gi + 1}.{ti + 1})  {taskName(t, groups[gi])}</span>
        </div>
      );
    })
  );

  const renderResourceOutline = () => (
    <>
      <div style={{ height: ROW_H, display: "flex", alignItems: "center", padding: "0 6px", cursor: "pointer", fontWeight: 700, fontSize: 12, userSelect: "none", background: selectedProject ? "#e8f0fc" : "#fff", color: "#333" }}
        onClick={() => { setSelectedProject(true); setSelected(null); setSelectedResource(null); }}>
        <span style={{ marginRight: 6, fontSize: 10 }}>◆</span>Project
      </div>
      {resourceRows.map((row, ri) => {
        if (row.type === "resGroup") {
          const key = `res-${row.resource.name}`;
          const isResSel = selectedResource === row.resource.name;
          const isDragOver = dragOverRes === row.resource.name && dragReorderRes && dragReorderRes !== row.resource.name;
          return (
            <div key={key}
              draggable={!!isOwner && !viewingVersion}
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; setDragReorderRes(row.resource.name); }}
              onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragReorderRes) setDragOverRes(row.resource.name); }}
              onDrop={(e) => { e.preventDefault(); if (dragReorderRes) { reorderResource(dragReorderRes, row.resource.name); setDragReorderRes(null); setDragOverRes(null); } }}
              onDragEnd={() => { setDragReorderRes(null); setDragOverRes(null); }}
              style={{ height: ROW_H, display: "flex", alignItems: "center", padding: "0 6px", cursor: "grab", fontWeight: 600, fontSize: 12, userSelect: "none", background: isResSel ? "#e8f0fc" : dragReorderRes === row.resource.name ? "#f0f0f0" : "#fff", borderTop: isDragOver ? "2px solid #2060c0" : "2px solid transparent", boxSizing: "border-box" }}
              onClick={(e) => { if (e.shiftKey) { toggleGroup(key); } else { setSelectedResource(row.resource.name); setSelected(null); setSelectedProject(false); setSelectedGroup(null); } }}
              onDoubleClick={() => toggleGroup(key)}>
              <span style={{ fontSize: 11, color: "#bbb", marginRight: 4, cursor: "grab", flexShrink: 0 }}>≡</span>
              <span style={{ width: 16, fontSize: 10, color: "#888", flexShrink: 0 }} onClick={(e) => { e.stopPropagation(); toggleGroup(key); }}>
                {collapsed[key] ? "▶" : "▼"}
              </span>
              <div style={{ width: 10, height: 10, borderRadius: 2, background: row.resource.color, marginRight: 6, flexShrink: 0, border: "1px solid rgba(0,0,0,0.1)" }} />
              <span>{row.resource.name}</span>
            </div>
          );
        }
        const { task: t, groupIndex: gi, taskIndex: ti } = row;
        const isSel = selected && selected.gi === gi && selected.ti === ti;
        return (
          <div key={`rt-${gi}-${ti}`} style={{ height: ROW_H, display: "flex", alignItems: "center", paddingLeft: 28, background: isSel ? "#e8f0fc" : "#fff", fontSize: 11.5, color: "#444", cursor: "pointer" }}
            onClick={() => { setSelected({ gi, ti }); setSelectedResource(null); setSelectedProject(false); setSelectedGroup(null); }}>
            <span style={{ color: "#aaa", marginRight: 4, fontSize: 10 }}>•</span>
            <span>{taskName(t, groups[gi])}</span>
          </div>
        );
      })}
    </>
  );

  const renderDayGridLines = (h) => days.map((d, i) => (
    <div key={`gl-${i}`} data-bg="1" style={{ position: "absolute", left: d.x, top: 0, width: 1, height: h, background: "#ececec", zIndex: 0 }} />
  ));

  return (
    <div ref={rootRef} tabIndex={0} onKeyDown={handleKeyDown}
      onClick={(e) => { if (e.target.tagName !== "INPUT" && e.target.tagName !== "SELECT") rootRef.current?.focus(); }}
      style={{ height: "100vh", display: "flex", flexDirection: "column", position: "relative", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif", fontSize: 12, color: "#333", background: "#fff", overflow: "hidden", userSelect: (drag || splitDrag) ? "none" : "auto", outline: "none" }}>
      {/* Toolbar */}
      <div style={{ height: 36, background: "#f5f5f5", borderBottom: "1px solid #d0d0d0", display: "flex", alignItems: "center", padding: "0 12px", gap: 12, flexShrink: 0 }}>
        <span style={{ fontWeight: 600, fontSize: 14, color: "#555" }}>TT</span>
        <span style={{ color: "#888" }}>Turnover {CURRENT_YEAR}</span>
        {isOwner && (
          <button onClick={() => setShowImport(true)} style={{
            padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc",
            borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555",
          }}>Import</button>
        )}
        {isOwner && viewMode !== "resource" && (
          <button onClick={() => setShowAddGroup(true)} style={{
            padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc",
            borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555",
          }}>+ Add Turn</button>
        )}
        {isOwner && viewMode !== "gantt" && (
          <button onClick={addResource} style={{
            padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc",
            borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555",
          }}>+ Add Resource</button>
        )}
        {isOwner && (
          <button onClick={sortGroupsByDate} style={{
            padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc",
            borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555",
          }}>Sort by Date</button>
        )}
        <button onClick={() => !viewingVersion && setShowReport(true)} style={{
          padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc",
          borderRadius: 4, background: "#fff", cursor: viewingVersion ? "default" : "pointer",
          color: viewingVersion ? "#bbb" : "#555",
        }}>Reports</button>
        <button onClick={() => { setShowVersions(!showVersions); clearSelection(); }} style={{
          padding: "4px 12px", fontSize: 11, fontWeight: 500, border: showVersions ? "1px solid #1a5cb0" : "1px solid #ccc",
          borderRadius: 4, background: showVersions ? "#2060c0" : "#fff", cursor: "pointer", color: showVersions ? "#fff" : "#555",
        }}>History</button>
        {isOwner && !viewingVersion && (
          <button onClick={() => saveVersion()} style={{
            padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc",
            borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555",
          }}>Save Version</button>
        )}
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 12 }}>
          <button onClick={jumpToToday} style={{ padding: "4px 12px", fontSize: 11, fontWeight: 500, border: "1px solid #ccc", borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555" }}>Today</button>
          <div style={{ display: "flex", borderRadius: 4, overflow: "hidden", border: "1px solid #ccc", background: "#fff" }}>
            <button onClick={expandAll} style={{ padding: "4px 10px", fontSize: 11, fontWeight: 500, border: "none", borderRight: "1px solid #e8e8e8", background: "transparent", cursor: "pointer", color: "#555" }}>▼ Expand all</button>
            <button onClick={collapseAll} style={{ padding: "4px 10px", fontSize: 11, fontWeight: 500, border: "none", background: "transparent", cursor: "pointer", color: "#555" }}>▶ Collapse all</button>
          </div>
          <div style={{ display: "flex", alignItems: "center", border: "1px solid #ccc", borderRadius: 4, background: "#fff", overflow: "hidden" }}>
            <button onClick={() => setZoom(z => Math.max(10, Math.round((Number(z) || 100) / 1.1)))} style={{
              width: 22, height: 22, border: "none", borderRight: "1px solid #e8e8e8",
              background: "transparent", cursor: "pointer", fontSize: 12, color: "#555", display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
            }}>−</button>
            <input
              value={zoom}
              onChange={(e) => {
                const v = e.target.value.replace(/[^0-9]/g, "");
                if (v === "") setZoom("");
                else setZoom(Math.max(10, Math.min(500, parseInt(v) || 100)));
              }}
              onBlur={(e) => { if (zoom === "" || zoom < 10) setZoom(100); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.target.blur(); }}
              style={{ width: 30, height: 22, border: "none",
                textAlign: "center", fontSize: 11, color: "#555", outline: "none", padding: 0, boxSizing: "border-box", background: "transparent",
              }}
            />
            <span style={{ fontSize: 10, color: "#888", marginRight: 2 }}>%</span>
            <button onClick={() => setZoom(z => Math.min(500, Math.round((Number(z) || 100) * 1.1)))} style={{
              width: 22, height: 22, border: "none", borderLeft: "1px solid #e8e8e8",
              background: "transparent", cursor: "pointer", fontSize: 12, color: "#555", display: "flex", alignItems: "center", justifyContent: "center", padding: 0,
            }}>+</button>
          </div>
          <div style={{ display: "flex", borderRadius: 4, overflow: "hidden", border: "1px solid #ccc" }}>
          {["gantt", "resource", "split"].map(m => (
            <div key={m} onClick={() => { setViewMode(m); clearSelection(); }} style={{
              padding: "4px 12px", fontSize: 11, cursor: "pointer",
              background: viewMode === m ? "#2060c0" : "#fff",
              color: viewMode === m ? "#fff" : "#555",
              fontWeight: viewMode === m ? 600 : 400,
            }}>{m === "gantt" ? "Gantt" : m === "resource" ? "Resource" : "Split"}</div>
          ))}
          </div>
          {/* Login button — only shown in production (Firebase available) */}
          {firebaseReady && (authLoading ? null : authUser ? (
            <button onClick={handleLogout} title={`Signed in as ${authUser.displayName || authUser.email}`} style={{
              padding: "4px 10px", fontSize: 10, fontWeight: 500, border: "1px solid #ccc",
              borderRadius: 4, background: "#fff", cursor: "pointer", color: "#888",
            }}>{isOwner ? "★" : "●"} Logout</button>
          ) : (
            <button onClick={handleLogin} style={{
              padding: "4px 10px", fontSize: 10, fontWeight: 500, border: "1px solid #ccc",
              borderRadius: 4, background: "#fff", cursor: "pointer", color: "#888",
            }}>Login</button>
          ))}
        </div>
      </div>

      {/* Find box (Cmd+F) — matches group address/abbrev only */}
      {findOpen && (
        <div style={{ position: "absolute", top: 42, right: 16, zIndex: 60, background: "#fff", border: "1px solid #bbb", borderRadius: 6, boxShadow: "0 4px 16px rgba(0,0,0,0.15)", padding: "6px 8px", display: "flex", alignItems: "center", gap: 8 }}>
          <input
            autoFocus
            value={findQuery}
            placeholder="Find turn by address…"
            onChange={(e) => { setFindQuery(e.target.value); findCycleRef.current = 0; }}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); jumpToFind(); }
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setFindOpen(false); setFindQuery(""); findCycleRef.current = 0; }
            }}
            style={{ width: 170, fontSize: 12, padding: "4px 6px", border: "1px solid #ccc", borderRadius: 4, outline: "none" }}
          />
          <span style={{ fontSize: 10, color: "#888", whiteSpace: "nowrap" }}>
            {findQuery.trim() ? `${findMatches.length} match${findMatches.length === 1 ? "" : "es"}` : ""}
          </span>
          <button onClick={() => { setFindOpen(false); setFindQuery(""); findCycleRef.current = 0; }} style={{ border: "none", background: "transparent", cursor: "pointer", color: "#888", fontSize: 12, padding: 0 }}>✕</button>
        </div>
      )}

      {/* Version preview banner */}
      {viewingVersion && (
        <div style={{ height: 32, background: "#fff3cd", borderBottom: "1px solid #e0c870", display: "flex", alignItems: "center", padding: "0 12px", gap: 12, flexShrink: 0, fontSize: 12 }}>
          <span style={{ color: "#785010", fontWeight: 600 }}>
            Viewing: {viewingVersion.name || new Date(viewingVersion.timestamp).toLocaleString()}
          </span>
          {isOwner && <button onClick={() => { setConfirmRestore(viewingVersion); }} style={{
            padding: "3px 10px", fontSize: 11, fontWeight: 600, border: "1px solid #c09030",
            borderRadius: 4, background: "#f0d870", cursor: "pointer", color: "#5a3e00",
          }}>Restore this version</button>}
          <button onClick={exitPreview} style={{
            padding: "3px 10px", fontSize: 11, border: "1px solid #ccc",
            borderRadius: 4, background: "#fff", cursor: "pointer", color: "#555",
          }}>Back to current</button>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        <div style={{ flex: 1, display: "flex", overflow: "hidden", opacity: viewingVersion ? 0.5 : 1 }}>
        {viewMode === "split" ? (
          /* ── Split View ── */
          <div ref={splitContainerRef} style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {/* Top: Gantt */}
            <div onClickCapture={() => { selectionSourceRef.current = "gantt"; }} style={{ flex: `${splitRatio} 1 0%`, display: "flex", minHeight: 0 }}>
              <div style={{ width: LEFT_W, flexShrink: 0, borderRight: "1px solid #c0c0c0", display: "flex", flexDirection: "column" }}>
                <div style={{ height: HEADER_H, borderBottom: "1px solid #c0c0c0", display: "flex", alignItems: "flex-end", padding: "0 8px 4px", fontWeight: 600, color: "#555", background: "#fafafa", flexShrink: 0 }}>Title</div>
                <div style={{ flex: 1, overflowY: "hidden" }} ref={outlineRef}
                  onWheel={(e) => { if (ganttRef.current) { ganttRef.current.scrollTop += e.deltaY; } }}>
                  <div style={{ height: ganttHeight }}>{renderGanttOutline()}</div>
                </div>
              </div>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
                <div style={{ height: HEADER_H, borderBottom: "1px solid #c0c0c0", overflow: "hidden", flexShrink: 0, background: "#fafafa" }} ref={headerRef}>
                  {renderTimelineHeader()}
                </div>
                <div style={{ flex: 1, overflow: "auto" }} ref={ganttRef} onScroll={handleGanttScroll}
                  onClick={(e) => { if (e.target === e.currentTarget || e.target.dataset?.bg) clearSelection(); }}>
                  <div style={{ width: chartW, height: ganttHeight, position: "relative" }} data-bg="1">
                    {renderDayGridLines(ganttHeight)}
                    {renderGanttShading(ganttHeight)}
                    {renderGanttBars(rows)}
                  </div>
                </div>
              </div>
            </div>
            {/* Draggable divider — 21px hit area (visual bar stays 5px via negative margins) for touch */}
            <div
              onMouseDown={(e) => { e.preventDefault(); setSplitDrag(true); }}
              onTouchStart={() => setSplitDrag(true)}
              style={{ height: 21, margin: "-8px 0", flexShrink: 0, cursor: "row-resize", display: "flex", alignItems: "center", touchAction: "none", position: "relative", zIndex: 5 }}>
              <div style={{ height: 5, width: "100%", background: "#d0d0d0", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <div style={{ width: 30, height: 3, borderRadius: 1.5, background: "#999" }} />
              </div>
            </div>
            {/* Bottom: Resource */}
            <div onClickCapture={() => { selectionSourceRef.current = "resource"; }} style={{ flex: `${1 - splitRatio} 1 0%`, display: "flex", minHeight: 0 }}>
              <div style={{ width: LEFT_W, flexShrink: 0, borderRight: "1px solid #c0c0c0", display: "flex", flexDirection: "column" }}>
                <div style={{ height: 22, borderBottom: "1px solid #c0c0c0", display: "flex", alignItems: "center", padding: "0 8px", fontWeight: 600, color: "#555", background: "#fafafa", flexShrink: 0, fontSize: 11 }}>Resource</div>
                <div style={{ flex: 1, overflowY: "hidden" }} ref={outlineRef2}
                  onWheel={(e) => { if (ganttRef2.current) { ganttRef2.current.scrollTop += e.deltaY; } }}>
                  <div style={{ height: resourceHeight }}>{renderResourceOutline()}</div>
                </div>
              </div>
              <div style={{ flex: 1, overflow: "auto" }} ref={ganttRef2} onScroll={handleResourceScroll}
                onClick={(e) => { if (e.target === e.currentTarget || e.target.dataset?.bg) clearSelection(); }}>
                <div style={{ width: chartW, height: resourceHeight, position: "relative" }} data-bg="1">
                  {renderDayGridLines(resourceHeight)}
                  {renderResourceShading(resourceHeight, resourceRows)}
                  {renderResourceBars(resourceRows)}
                </div>
              </div>
            </div>
          </div>
        ) : (
        <>
        {/* ── Left: Outline ── */}
        <div style={{ width: LEFT_W, flexShrink: 0, borderRight: "1px solid #c0c0c0", display: "flex", flexDirection: "column" }}>
          <div style={{ height: HEADER_H, borderBottom: "1px solid #c0c0c0", display: "flex", alignItems: "flex-end", padding: "0 8px 4px", fontWeight: 600, color: "#555", background: "#fafafa", flexShrink: 0 }}>
            {viewMode === "gantt" ? "Title" : "Resource"}
          </div>
          <div style={{ flex: 1, overflowY: "hidden" }} ref={outlineRef}
            onWheel={(e) => { if (ganttRef.current) { ganttRef.current.scrollTop += e.deltaY; } }}>
            <div style={{ height: totalHeight }}>
              {viewMode === "gantt" ? renderGanttOutline() : renderResourceOutline()}
            </div>
          </div>
        </div>

        {/* ── Center: Chart ── */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div style={{ height: HEADER_H, borderBottom: "1px solid #c0c0c0", overflow: "hidden", flexShrink: 0, background: "#fafafa" }} ref={headerRef}>
            {renderTimelineHeader()}
          </div>
          <div style={{ flex: 1, overflow: "auto" }} ref={ganttRef} onScroll={handleGanttScroll}
            onClick={(e) => { if (e.target === e.currentTarget || e.target.dataset?.bg) clearSelection(); }}>
            <div style={{ width: chartW, height: totalHeight, position: "relative" }} data-bg="1">
              {renderDayGridLines(totalHeight)}
              {viewMode === "gantt" ? (
                <>
                  {renderGanttShading(totalHeight)}
                  {renderGanttBars(rows)}
                </>
              ) : (
                <>
                  {renderResourceShading(totalHeight, resourceRows)}
                  {renderResourceBars(resourceRows)}
                </>
              )}
            </div>
          </div>
        </div>
        </>
        )}
        </div>

        {/* ── Right: Sidebar (owner only; History panel available to all users) ── */}
        {(isOwner || showVersions) && (
        <div style={{ position: "relative", flexShrink: 0 }}>
        {viewingVersion && !showVersions && <div style={{ position: "absolute", inset: 0, zIndex: 10, cursor: "default" }} />}
        {showVersions ? (
          <div style={{ width: RIGHT_W, flexShrink: 0, borderLeft: "1px solid #c0c0c0", background: "#fafafa", overflowY: "auto", fontSize: 12, display: "flex", flexDirection: "column" }}>
            <div style={{ padding: 12, borderBottom: "1px solid #ddd" }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: "#333", marginBottom: 4 }}>Version History</div>
              <div style={{ fontSize: 10, color: "#999" }}>{versionList.length} version{versionList.length !== 1 ? "s" : ""}</div>
            </div>
            <div style={{ flex: 1, overflowY: "auto" }}>
              {versionList.map((v) => {
                const dt = new Date(v.timestamp);
                const isActive = viewingVersion && viewingVersion.id === v.id;
                return (
                  <div key={v.id} style={{
                    padding: "8px 12px", borderBottom: "1px solid #eee", cursor: "pointer",
                    background: isActive ? "#e8f0fc" : "transparent",
                  }} onClick={() => previewVersion(v)}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      {renamingId === v.id ? (
                        <input
                          autoFocus
                          defaultValue={v.name || ""}
                          placeholder={dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.target.dataset.committed = "1"; renameVersion(v.id, e.target.value); setRenamingId(null); }
                            if (e.key === "Escape") { e.target.dataset.committed = "1"; setRenamingId(null); }
                          }}
                          onBlur={(e) => { if (!e.target.dataset.committed) renameVersion(v.id, e.target.value); setRenamingId(null); }}
                          style={{ fontWeight: 600, fontSize: 11, color: "#333", border: "1px solid #ccc", borderRadius: 3, padding: "1px 4px", width: "100%", outline: "none" }}
                        />
                      ) : (
                        <div style={{ fontWeight: 600, fontSize: 11, color: "#333" }}>
                          {v.name || dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
                        </div>
                      )}
                      {isOwner && (
                      <div style={{ position: "relative" }}>
                        <button onClick={(e) => {
                          e.stopPropagation();
                          setVersionMenuId(versionMenuId === v.id ? null : v.id);
                        }} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 14, color: "#999", padding: "0 4px" }}>⋮</button>
                        {versionMenuId === v.id && (
                          <div style={{ position: "absolute", right: 0, top: 20, background: "#fff", border: "1px solid #ddd", borderRadius: 4, boxShadow: "0 4px 12px rgba(0,0,0,0.15)", zIndex: 10, minWidth: 120 }}>
                          <div style={{ padding: "6px 12px", fontSize: 11, cursor: "pointer", color: "#444" }}
                            onMouseEnter={(e) => e.target.style.background = "#f0f0f0"}
                            onMouseLeave={(e) => e.target.style.background = "transparent"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setVersionMenuId(null);
                              setRenamingId(v.id);
                            }}>Rename</div>
                          <div style={{ padding: "6px 12px", fontSize: 11, cursor: "pointer", color: "#444" }}
                            onMouseEnter={(e) => e.target.style.background = "#f0f0f0"}
                            onMouseLeave={(e) => e.target.style.background = "transparent"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setVersionMenuId(null);
                              setConfirmRestore(v);
                            }}>Restore</div>
                          <div style={{ padding: "6px 12px", fontSize: 11, cursor: "pointer", color: "#c04040" }}
                            onMouseEnter={(e) => e.target.style.background = "#f0f0f0"}
                            onMouseLeave={(e) => e.target.style.background = "transparent"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setVersionMenuId(null);
                              deleteVersion(v.id);
                            }}>Delete</div>
                        </div>
                        )}
                      </div>
                      )}
                    </div>
                    <div style={{ fontSize: 10, color: "#888", marginTop: 2 }}>
                      {dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} at {dt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                    </div>
                  </div>
                );
              })}
              {versionList.length === 0 && (
                <div style={{ padding: 20, textAlign: "center", color: "#999", fontSize: 11 }}>
                  No versions saved yet
                </div>
              )}
            </div>
          </div>
        ) : selectedGroup !== null ? (
          <GroupSidebar group={groups[selectedGroup]} gi={selectedGroup} onUpdate={updateGroup} />
        ) : selectedProject ? (
          <ProjectSidebar
            projectStart={projectStart} projectEnd={projectEnd}
            onStartChange={(d) => { pushUndo(); setProjectStart(d); }} onEndChange={(d) => { pushUndo(); setProjectEnd(d); }}
            resources={resources} onToggleGlobalHoliday={toggleGlobalHoliday}
          />
        ) : selected ? (
          <Sidebar task={selectedTask} group={selected ? groups[selected.gi] : null} gi={selected?.gi} ti={selected?.ti} onUpdate={updateTask} onExpandAll={expandAll} onCollapseAll={collapseAll} resources={resources} getResource={getResource} />
        ) : selectedResource ? (
          <ResourceSidebar resource={resourceMap[selectedResource]} onUpdate={updateResource} onRename={renameResource} onAdd={addResource} onExpandAll={expandAll} onCollapseAll={collapseAll} onApplyRule={applySchedulingRule} />
        ) : viewMode === "gantt" ? (
          <Sidebar task={null} gi={null} ti={null} onUpdate={updateTask} onExpandAll={expandAll} onCollapseAll={collapseAll} resources={resources} getResource={getResource} />
        ) : (
          <ResourceSidebar resource={null} onUpdate={updateResource} onRename={renameResource} onAdd={addResource} onExpandAll={expandAll} onCollapseAll={collapseAll} onApplyRule={applySchedulingRule} />
        )}
        </div>
        )}
      </div>
      {showImport && <ImportDialog onImport={handleImport} onClose={() => setShowImport(false)} />}
      {showAddGroup && <AddGroupDialog onAdd={(row) => { handleImport([row]); setShowAddGroup(false); }} onClose={() => setShowAddGroup(false)} />}
      {showReport && <ReportDialog groups={groups} resources={resources} getResource={getResource} saveVersion={saveReportVersion} versionList={versionList} versionSnapsRef={versionSnapsRef} onClose={() => setShowReport(false)} />}
      {confirmRestore && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100 }}>
          <div style={{ background: "#fff", borderRadius: 8, padding: 20, width: 380, boxShadow: "0 8px 30px rgba(0,0,0,0.2)" }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: "#333", marginBottom: 8 }}>Restore version?</div>
            <div style={{ fontSize: 12, color: "#555", lineHeight: 1.5, marginBottom: 16 }}>
              This will replace all current data with the version from{" "}
              <strong>{new Date(confirmRestore.timestamp).toLocaleString()}</strong>
              {confirmRestore.name ? ` ("${confirmRestore.name}")` : ""}.
              Your current state will be added to the undo history.
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setConfirmRestore(null)} style={{
                padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer",
                border: "1px solid #ccc", background: "#fff", color: "#555",
              }}>Cancel</button>
              <button onClick={() => { restoreVersion(confirmRestore); setConfirmRestore(null); }} style={{
                padding: "6px 16px", fontSize: 12, borderRadius: 4, cursor: "pointer",
                border: "1px solid #c09030", background: "#f0d870", color: "#5a3e00", fontWeight: 600,
              }}>Restore</button>
            </div>
          </div>
        </div>
      )}
      {deleteHint && (
        <div style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "#333", color: "#fff", padding: "8px 16px", borderRadius: 6, fontSize: 12, fontWeight: 500, zIndex: 200, boxShadow: "0 4px 12px rgba(0,0,0,0.2)", whiteSpace: "nowrap" }}>
          {deleteHint}
        </div>
      )}
    </div>
  );
}
