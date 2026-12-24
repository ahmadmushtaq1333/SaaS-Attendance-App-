import { useState } from "react";
import { createPortal } from "react-dom";
import { X, FileSpreadsheet, FileText, Printer, FileDown } from "lucide-react";
import AnimatedPresence from "../ui/AnimatedPresence";
import { exportAttendanceCsv, exportAttendanceExcel } from "../../utils/exportExcel";
import { exportAttendancePdf } from "../../utils/exportPdf";
import { useToast } from "../ui/ToastProvider";

export default function ExportModal({
  open,
  onClose,
  report,
  courses = [],
  activeCourseId,
  sessions = [],
  user = null,
}) {
  const toast = useToast();
  const [courseCode, setCourseCode] = useState("");
  const [scope, setScope] = useState("all"); // "all" | "single"
  const [singleSessionId, setSingleSessionId] = useState(() => (sessions[0]?.id ? String(sessions[0].id) : ""));
  const [exportingMode, setExportingMode] = useState(null); // null | "excel" | "pdf"
  const isExporting = exportingMode !== null;

  const instructorFallback =
    user?.full_name || user?.email?.split("@")[0] || "";

  const handleExcel = async () => {
    if (!report) return;
    setExportingMode("excel");
    try {
      await exportAttendanceExcel(report, courses, activeCourseId, {
        courseCode,
        instructorName: instructorFallback,
        singleSessionId: scope === "single" ? singleSessionId : null,
      });
      toast.success("Excel report downloaded.");
      onClose?.();
    } catch (err) {
      toast.error("Excel export failed: " + (err?.message || "Unknown error"));
    } finally {
      setExportingMode(null);
    }
  };

  const handlePdf = async () => {
    if (!report) return;
    setExportingMode("pdf");
    try {
      await exportAttendancePdf(report, courses, activeCourseId, {
        courseCode,
        instructorName: instructorFallback,
        singleSessionId: scope === "single" ? singleSessionId : null,
      });
      toast.success("Landscape PDF report downloaded.");
      onClose?.();
    } catch (err) {
      toast.error("PDF export failed: " + (err?.message || "Unknown error"));
    } finally {
      setExportingMode(null);
    }
  };

  const handleCsv = () => {
    if (!report) return;
    try {
      exportAttendanceCsv(report, activeCourseId, {
        singleSessionId: scope === "single" ? singleSessionId : null,
      });
      toast.success("CSV report downloaded.");
      onClose?.();
    } catch (err) {
      toast.error("CSV export failed: " + (err?.message || "Unknown error"));
    }
  };

  const handlePrint = () => {
    onClose?.();
    setTimeout(() => window.print(), 220);
  };

  return createPortal(
    <AnimatedPresence
      show={open}
      duration={190}
      enterClass="ui-backdrop-in"
      exitClass="ui-backdrop-out"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1250,
        background: "rgba(6, 11, 24, 0.65)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export Attendance Report"
        className={open ? "ui-modal-in" : "ui-modal-out"}
        style={{
          width: "100%",
          maxWidth: 460,
          background: "var(--bg-surface)",
          border: "1px solid var(--glass-border)",
          borderRadius: 18,
          padding: 22,
          display: "flex",
          flexDirection: "column",
          gap: 16,
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.45)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>Export Attendance Report</h3>
            <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--text-muted)" }}>
              {report?.institution_name || "Quorum"} · {report?.course_name}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close export dialog" className="btn-secondary" style={{ padding: 7 }}>
            <X size={15} />
          </button>
        </div>

        <div>
          <label htmlFor="exp-code" className="text-meta" style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
            Optional Course Code (for official header)
          </label>
          <input
            id="exp-code"
            type="text"
            className="form-input"
            value={courseCode}
            onChange={(e) => setCourseCode(e.target.value)}
            placeholder="e.g. CS-301"
            style={{ fontSize: 13 }}
          />
        </div>

        {sessions.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span className="text-meta" style={{ fontSize: 12, fontWeight: 600 }}>Scope</span>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={() => setScope("all")}
                className={scope === "all" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1, justifyContent: "center", fontSize: 12.5 }}
              >
                Full Matrix ({sessions.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("single");
                  if (!singleSessionId && sessions[0]?.id) setSingleSessionId(String(sessions[0].id));
                }}
                className={scope === "single" ? "btn-primary" : "btn-secondary"}
                style={{ flex: 1, justifyContent: "center", fontSize: 12.5 }}
              >
                Single Session
              </button>
            </div>

            {scope === "single" && (
              <select
                className="form-input"
                value={singleSessionId}
                onChange={(e) => setSingleSessionId(e.target.value)}
                style={{ fontSize: 13 }}
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    Session {s.session_number ?? s.id}
                    {s.topic ? ` · ${s.topic}` : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 4 }}>
          <button
            type="button"
            onClick={handleExcel}
            disabled={isExporting || !report}
            className="btn-primary teacher-touch-btn"
            style={{ width: "100%", justifyContent: "center", fontSize: 13.5 }}
          >
            <FileSpreadsheet size={15} /> {exportingMode === "excel" ? "Generating Excel…" : "Download Excel (.xlsx)"}
          </button>

          <button
            type="button"
            onClick={handlePdf}
            disabled={isExporting || !report}
            className="btn-secondary teacher-touch-btn"
            style={{
              width: "100%",
              justifyContent: "center",
              fontSize: 13.5,
              borderColor: "var(--tier-safe-border)",
              color: "var(--emerald)",
            }}
          >
            <FileDown size={15} /> {exportingMode === "pdf" ? "Generating PDF…" : "Download PDF (Landscape)"}
          </button>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={handleCsv}
              disabled={isExporting || !report}
              className="btn-secondary teacher-touch-btn"
              style={{ flex: 1, justifyContent: "center", fontSize: 13 }}
            >
              <FileText size={14} /> Download CSV
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={isExporting || !report}
              className="btn-secondary teacher-touch-btn"
              style={{ flex: 1, justifyContent: "center", fontSize: 13 }}
            >
              <Printer size={14} /> Print Sheet
            </button>
          </div>
        </div>
      </div>
    </AnimatedPresence>,
    document.body
  );
}
