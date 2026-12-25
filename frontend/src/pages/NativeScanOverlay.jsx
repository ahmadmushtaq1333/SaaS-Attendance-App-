import { useEffect, useRef, useState } from "react";
import { CheckCircle2, AlertCircle, Clock, ShieldAlert, ArrowRight, ScanLine, BookOpen, Home, LogOut, WifiOff } from "lucide-react";
import API from "../services/api";
import { saveScanOffline } from "../services/offline";

export default function NativeScanOverlay({
  tokenUuid,
  user,
  fromLogin = false,
  onDone,
  onOpenScanner,
  onOpenCourse,
  onLogout,
}) {
  const [state, setState] = useState("processing"); // processing | success | already_recorded | offline_queued | error | wrong_role
  const [meta, setMeta] = useState({
    courseId: null,
    courseName: "",
    sessionTopic: "",
    message: "",
    timestamp: "",
  });
  const submittedRef = useRef(false);

  useEffect(() => {
    if (submittedRef.current) return;
    submittedRef.current = true;

    if (!user || user.role !== "student") {
      setState("wrong_role");
      return;
    }

    if (!tokenUuid) {
      setState("error");
      setMeta({
        courseName: "",
        sessionTopic: "",
        message: "This QR link appears incomplete. Please scan the live QR code again.",
        timestamp: "",
      });
      return;
    }

    const markFromNativeCamera = async () => {
      const postMark = () =>
        API.post("/attendance/mark/", {
          token_uuid: tokenUuid,
          source: "native_camera",
        });

      try {
        let res;
        try {
          res = await postMark();
        } catch (firstErr) {
          const isCanceledFirst =
            firstErr.code === "ERR_CANCELED" ||
            firstErr.name === "CanceledError" ||
            firstErr.name === "AbortError";
          if (!isCanceledFirst && (!firstErr.response || firstErr.code === "ECONNABORTED")) {
            await new Promise((r) => setTimeout(r, 600));
            res = await postMark();
          } else {
            throw firstErr;
          }
        }
        const nowText = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        setMeta({
          courseId: res.data?.course_id || null,
          courseName: res.data?.course_name || "",
          sessionTopic: res.data?.session_topic || "",
          message: res.data?.already_recorded
            ? "You are already marked present for this session."
            : "Your attendance has been verified and recorded.",
          timestamp: nowText,
        });
        setState(res.data?.already_recorded ? "already_recorded" : "success");
      } catch (err) {
        const isCanceled =
          err.code === "ERR_CANCELED" ||
          err.name === "CanceledError" ||
          err.name === "AbortError";
        if (isCanceled) {
          setMeta({
            courseName: "",
            sessionTopic: "",
            message: "Request was canceled before finishing. Please scan again.",
            timestamp: "",
          });
          setState("error");
          return;
        }

        const data = err.response?.data;
        if (!err.response || err.code === "ECONNABORTED") {
          try {
            await saveScanOffline(tokenUuid);
            setMeta({
              courseId: null,
              courseName: "",
              sessionTopic: "",
              message: "Couldn't reach server — your scan was saved offline and will sync automatically when reconnected.",
              timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            });
            setState("offline_queued");
          } catch {
            setMeta({
              courseName: "",
              sessionTopic: "",
              message: "Connection dropped before attendance could be saved. Please scan again.",
              timestamp: "",
            });
            setState("error");
          }
          return;
        }

        if (data?.code === "TOKEN_EXPIRED") {
          onOpenScanner?.(
            fromLogin
              ? "Signed in! Point your camera at the current QR code to finish marking."
              : "QR code rotated — point your camera at the latest code."
          );
          return;
        }

        setMeta({
          courseName: "",
          sessionTopic: "",
          message: data?.error || "Could not mark attendance from this QR code.",
          timestamp: "",
        });
        setState("error");
      }
    };

    markFromNativeCamera();
  }, [tokenUuid, user, fromLogin, onOpenScanner]);

  return (
    <div
      className="ui-fade-in"
      style={{
        minHeight: "62vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px 12px",
      }}
    >
      <div
        className="glass-a"
        style={{
          width: "100%",
          maxWidth: 380,
          margin: "0 auto",
          padding: "26px 20px 20px",
          borderRadius: 22,
          textAlign: "center",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          boxSizing: "border-box",
          border: "1px solid var(--tier-safe-border)",
        }}
      >
        {state === "processing" && (
          <>
            <div
              className="skeleton"
              style={{ width: 64, height: 64, borderRadius: "50%" }}
            />
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
              Marking your attendance…
            </h2>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-muted)" }}>
              Verifying live session link securely.
            </p>
            <div className="skeleton" style={{ width: "70%", height: 14, borderRadius: 8 }} />
          </>
        )}

        {(state === "success" || state === "already_recorded") && (
          <>
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: "50%",
                background: "var(--emerald-dim)",
                border: "1px solid var(--tier-safe-border)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <CheckCircle2 size={30} color="var(--emerald)" />
            </div>

            <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
              <h2
                style={{
                  margin: 0,
                  fontSize: 20,
                  fontWeight: 800,
                  lineHeight: 1.2,
                  letterSpacing: "-0.02em",
                  color: "var(--text-primary)",
                  textWrap: "balance",
                }}
              >
                {state === "success"
                  ? "Attendance Marked"
                  : "Already Marked Present"}
              </h2>

              {meta.courseName && (
                <div
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: 12,
                    background: "var(--emerald-dim)",
                    border: "1px solid var(--tier-safe-border)",
                    boxSizing: "border-box",
                  }}
                >
                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 700,
                      lineHeight: 1.32,
                      color: "var(--emerald)",
                      textWrap: "balance",
                    }}
                  >
                    {meta.courseName}
                  </div>
                  {meta.sessionTopic && (
                    <div
                      style={{
                        fontSize: 12,
                        color: "var(--text-secondary)",
                        marginTop: 2,
                        textWrap: "balance",
                      }}
                    >
                      {meta.sessionTopic}
                    </div>
                  )}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  flexWrap: "wrap",
                  fontSize: 12.5,
                  color: "var(--text-muted)",
                  marginTop: 2,
                }}
              >
                <span>
                  {state === "success"
                    ? "Verified & saved"
                    : "Already recorded for this session"}
                </span>
                {meta.timestamp && (
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    · <Clock size={12} /> {meta.timestamp}
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%", marginTop: 2 }}>
              {meta.courseId && onOpenCourse ? (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onOpenCourse(meta.courseId, meta.courseName)}
                  style={{
                    width: "100%",
                    minHeight: 46,
                    padding: "11px 16px",
                    borderRadius: 12,
                    fontSize: 14,
                    fontWeight: 600,
                    justifyContent: "center",
                    boxSizing: "border-box",
                  }}
                >
                  <BookOpen size={16} /> Confirm — Open Course
                </button>
              ) : null}
              <button
                type="button"
                className={meta.courseId && onOpenCourse ? "btn-secondary" : "btn-primary"}
                onClick={onDone}
                style={{
                  width: "100%",
                  minHeight: 44,
                  padding: "11px 16px",
                  borderRadius: 12,
                  fontSize: 14,
                  fontWeight: 600,
                  justifyContent: "center",
                  boxSizing: "border-box",
                }}
              >
                <Home size={16} /> Main Dashboard
              </button>
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  style={{
                    width: "100%",
                    minHeight: 42,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 7,
                    padding: "10px 16px",
                    borderRadius: 12,
                    background: "transparent",
                    border: "1px solid var(--glass-border)",
                    color: "var(--text-muted)",
                    fontSize: 13.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    boxSizing: "border-box",
                  }}
                >
                  <LogOut size={15} /> Logout
                </button>
              )}
            </div>
          </>
        )}

        {state === "offline_queued" && (
          <>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: "50%",
                background: "rgba(245, 158, 11, 0.14)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <WifiOff size={30} color="var(--warning)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                Saved Offline (Pending Sync)
              </h2>
              <p style={{ margin: "8px 0 0", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                {meta.message}
              </p>
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={onDone}
              style={{ width: "100%", justifyContent: "center" }}
            >
              Main Dashboard <ArrowRight size={15} />
            </button>
          </>
        )}

        {state === "wrong_role" && (
          <>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: "50%",
                background: "rgba(245, 158, 11, 0.14)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ShieldAlert size={30} color="var(--warning)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                Student Account Required
              </h2>
              <p style={{ margin: "8px 0 0", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                QR attendance check-in links are only for student accounts.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={onDone}
              style={{ width: "100%", justifyContent: "center" }}
            >
              Go to Dashboard <ArrowRight size={15} />
            </button>
          </>
        )}

        {state === "error" && (
          <>
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: "50%",
                background: "rgba(248, 113, 113, 0.14)",
                border: "1px solid rgba(248, 113, 113, 0.35)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <AlertCircle size={30} color="var(--danger)" />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                Couldn&apos;t Mark Attendance
              </h2>
              <p style={{ margin: "8px 0 0", fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                {meta.message}
              </p>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%", marginTop: 4 }}>
              {user?.role === "student" && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => onOpenScanner?.("Point your camera at the live QR code.")}
                  style={{ width: "100%", justifyContent: "center" }}
                >
                  <ScanLine size={15} /> Open Live Scanner
                </button>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={onDone}
                style={{ width: "100%", justifyContent: "center" }}
              >
                Go to Dashboard
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
