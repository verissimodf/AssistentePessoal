import { useEffect, useRef, useState } from "react";

export type AvatarState = "idle" | "listening" | "thinking" | "speaking";

/** Estados do avatar para a Workforce (proposta de autonomia verificável). */
export type WorkforceAvatarState =
  | "idle"
  | "queued"
  | "running"
  | "awaiting_approval"
  | "verification"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown"
  | "disconnected";

export interface Avatar3DProps {
  state: AvatarState;
  level?: number;
  audioLevel?: number;
  /** Estado da workforce (independente do estado de voz). */
  workforceState?: WorkforceAvatarState;
  /** Texto opcional para exibir (ex.: nome da etapa, mensagem de erro). */
  workforceLabel?: string;
  /** Se há conexão com o backend. */
  connected?: boolean;
}

/**
 * Holographic 3D Avatar Core (Three.js WebGL with memory hygiene & harmonic damping).
 * Dynamic import ensures SSR safety. Includes graceful CSS/SVG fallback for headless/jsdom environments.
 */
export function Avatar3D({
  state,
  level = 0,
  audioLevel,
  workforceState = "idle",
  workforceLabel,
  connected = true,
}: Avatar3DProps) {
  const mount = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(audioLevel !== undefined ? audioLevel : level);
  const workforceStateRef = useRef(workforceState);
  const workforceLabelRef = useRef(workforceLabel);
  const connectedRef = useRef(connected);
  const [webglSupported, setWebglSupported] = useState(true);

  stateRef.current = state;
  levelRef.current = audioLevel !== undefined ? audioLevel : level;
  workforceStateRef.current = workforceState;
  workforceLabelRef.current = workforceLabel;
  connectedRef.current = connected;

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};

    import("three")
      .then((THREE) => {
        if (disposed || !mount.current) return;
        const el = mount.current;

        // Paleta holográfica inspirada em design-dna (--primary, --accent, --cyan)
        const colorPrimary = new THREE.Color("#3fd6f0");
        const colorAccent = new THREE.Color("#f2a93b");
        const colorListening = new THREE.Color("#22d3ee");
        const colorSpeaking = new THREE.Color("#38bdf8");
        // Cores para estados da Workforce (proposta de autonomia verificável)
        const colorQueued = new THREE.Color("#3fd6f0"); // azul - na fila
        const colorRunning = new THREE.Color("#3fd6f0"); // azul - executando
        const colorAwaitingApproval = new THREE.Color("#f2a93b"); // âmbar - aprovação pendente
        const colorVerification = new THREE.Color("#22d3ee"); // ciano - verificação
        const colorCompleted = new THREE.Color("#22c55e"); // verde - concluído verificado
        const colorFailed = new THREE.Color("#ef4444"); // vermelho - falha
        const colorCancelled = new THREE.Color("#6b7280"); // cinza - cancelado
        const colorUnknown = new THREE.Color("#f59e0b"); // âmbar - desconhecido
        const colorDisconnected = new THREE.Color("#6b7280"); // cinza - desconectado

        let renderer: InstanceType<typeof THREE.WebGLRenderer>;
        try {
          renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: true,
            powerPreference: "high-performance",
          });
        } catch {
          setWebglSupported(false);
          return;
        }

        if (!renderer.getContext()) {
          setWebglSupported(false);
          return;
        }

        renderer.setPixelRatio(
          Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio : 1),
        );
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
        camera.position.z = 8.5;

        const group = new THREE.Group();
        scene.add(group);

        // Geometrias e Materiais com gerenciamento de ciclo de vida
        const shellGeo = new THREE.IcosahedronGeometry(1.6, 2);
        const shellMat = new THREE.MeshBasicMaterial({
          color: colorPrimary,
          wireframe: true,
          transparent: true,
          opacity: 0.35,
        });
        const shell = new THREE.Mesh(shellGeo, shellMat);

        const coreGeo = new THREE.SphereGeometry(0.75, 48, 48);
        const coreMat = new THREE.MeshBasicMaterial({
          color: colorPrimary,
          transparent: true,
          opacity: 0.85,
        });
        const core = new THREE.Mesh(coreGeo, coreMat);

        const haloGeo = new THREE.SphereGeometry(0.95, 32, 32);
        const haloMat = new THREE.MeshBasicMaterial({
          color: colorPrimary,
          transparent: true,
          opacity: 0.12,
        });
        const halo = new THREE.Mesh(haloGeo, haloMat);

        group.add(shell, core, halo);

        // Anéis orbitais
        const ringConfigs = [2.1, 2.5, 2.9];
        const rings = ringConfigs.map((r, i) => {
          const rGeo = new THREE.TorusGeometry(r, 0.012, 8, 160);
          const rMat = new THREE.MeshBasicMaterial({
            color: i === 1 ? colorAccent : colorPrimary,
            transparent: true,
            opacity: 0.6,
          });
          const ring = new THREE.Mesh(rGeo, rMat);
          ring.rotation.x = Math.PI / 2 + i * 0.35;
          group.add(ring);
          return ring;
        });

        // Partículas ambientais
        const particleCount = 600;
        const pts = new Float32Array(particleCount * 3);
        for (let i = 0; i < particleCount; i++) {
          const r = 2 + Math.random() * 1.8;
          const th = Math.random() * Math.PI * 2;
          const ph = Math.acos(2 * Math.random() - 1);
          pts.set(
            [r * Math.sin(ph) * Math.cos(th), r * Math.sin(ph) * Math.sin(th), r * Math.cos(ph)],
            i * 3,
          );
        }
        const particleGeo = new THREE.BufferGeometry();
        particleGeo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
        const particleMat = new THREE.PointsMaterial({
          color: colorPrimary,
          size: 0.025,
          transparent: true,
          opacity: 0.7,
        });
        const particles = new THREE.Points(particleGeo, particleMat);
        scene.add(particles);

        const resize = () => {
          if (!el) return;
          const w = el.clientWidth || 300;
          const h = el.clientHeight || 300;
          renderer.setSize(w, h);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
        };
        resize();

        const ro = new ResizeObserver(resize);
        ro.observe(el);

        let raf = 0;
        let smoothSpeed = 0.5;
        let smoothLevel = 0;
        const clock = new THREE.Clock();

        const tick = () => {
          const t = clock.getElapsedTime();
          const s = stateRef.current;
          const ws = workforceStateRef.current;
          const connected = connectedRef.current;
          const rawLvl = Math.max(0, Math.min(1, levelRef.current || 0));

          // Modulação acústica orgânica multi-frequência
          const harmonic =
            Math.sin(t * 7.5) * 0.12 + Math.cos(t * 13.2) * 0.08 + Math.sin(t * 21.0) * 0.04;
          const audioBoost =
            s === "speaking"
              ? Math.max(rawLvl, 0.28 + harmonic)
              : s === "listening"
                ? Math.max(rawLvl, 0.12 + harmonic * 0.6)
                : rawLvl;

          // Velocidade alvo baseada no estado de voz
          const voiceTargetSpeed =
            s === "thinking" ? 2.6 : s === "listening" ? 1.5 : s === "speaking" ? 1.25 : 0.45;

          // Velocidade alvo baseada no estado da workforce
          let workforceTargetSpeed = 0.45;
          let workforceTargetColor = colorPrimary;
          let workforceHaloPulse = 1.0;
          let workforceHaloOpacity = 0.12;
          let workforceRingSpeedMult = 1.0;
          let workforcePulseRate = 2.2;
          let workforcePulseAmp = 0.035;

          switch (ws) {
            case "idle":
            case "queued":
              workforceTargetSpeed = 0.3;
              workforceTargetColor = colorQueued;
              workforceHaloPulse = 1.0;
              workforceHaloOpacity = 0.08;
              workforceRingSpeedMult = 0.3;
              workforcePulseRate = 1.5;
              workforcePulseAmp = 0.02;
              break;
            case "running":
              workforceTargetSpeed = 1.8;
              workforceTargetColor = colorRunning;
              workforceHaloPulse = 1.0;
              workforceHaloOpacity = 0.15;
              workforceRingSpeedMult = 1.0;
              workforcePulseRate = 3.0;
              workforcePulseAmp = 0.05;
              break;
            case "awaiting_approval":
              workforceTargetSpeed = 0.15;
              workforceTargetColor = colorAwaitingApproval;
              workforceHaloPulse = 1.0 + Math.sin(t * 1.5) * 0.15;
              workforceHaloOpacity = 0.25;
              workforceRingSpeedMult = 0.1;
              workforcePulseRate = 1.5;
              workforcePulseAmp = 0.08;
              break;
            case "verification":
              workforceTargetSpeed = 0.8;
              workforceTargetColor = colorVerification;
              workforceHaloPulse = 1.0 + Math.sin(t * 4.0) * 0.1;
              workforceHaloOpacity = 0.2;
              workforceRingSpeedMult = 0.5;
              workforcePulseRate = 4.0;
              workforcePulseAmp = 0.04;
              break;
            case "completed":
              workforceTargetSpeed = 0.4;
              workforceTargetColor = colorCompleted;
              workforceHaloPulse = 1.0;
              workforceHaloOpacity = 0.12;
              workforceRingSpeedMult = 0.3;
              workforcePulseRate = 2.0;
              workforcePulseAmp = 0.03;
              break;
            case "failed":
              workforceTargetSpeed = 0.0;
              workforceTargetColor = colorFailed;
              workforceHaloPulse = 1.0;
              workforceHaloOpacity = 0.3;
              workforceRingSpeedMult = 0.0;
              workforcePulseRate = 0.5;
              workforcePulseAmp = 0.0;
              break;
            case "cancelled":
              workforceTargetSpeed = 0.0;
              workforceTargetColor = colorCancelled;
              workforceHaloPulse = 1.0;
              workforceHaloOpacity = 0.15;
              workforceRingSpeedMult = 0.0;
              workforcePulseRate = 0.5;
              workforcePulseAmp = 0.0;
              break;
            case "unknown":
              workforceTargetSpeed = 0.2;
              workforceTargetColor = colorUnknown;
              workforceHaloPulse = 1.0 + Math.sin(t * 1.0) * 0.1;
              workforceHaloOpacity = 0.2;
              workforceRingSpeedMult = 0.1;
              workforcePulseRate = 1.0;
              workforcePulseAmp = 0.05;
              break;
            case "disconnected":
              workforceTargetSpeed = 0.0;
              workforceTargetColor = colorDisconnected;
              workforceHaloPulse = 1.0;
              workforceHaloOpacity = 0.08;
              workforceRingSpeedMult = 0.0;
              workforcePulseRate = 0.5;
              workforcePulseAmp = 0.0;
              break;
          }

          // Combina velocidade de voz com workforce (workforce tem prioridade quando não idle)
          const isWorkforceActive = !["idle", "queued", "disconnected"].includes(ws);
          const targetSpeed = isWorkforceActive
            ? Math.max(voiceTargetSpeed, workforceTargetSpeed)
            : voiceTargetSpeed;
          smoothSpeed += (targetSpeed - smoothSpeed) * 0.08;
          smoothLevel += (audioBoost - smoothLevel) * 0.12;

          // Pulsação suave (lerp harmônico) - combina voz e workforce
          const voicePulse = 1 + Math.sin(t * 2.2) * 0.035 + smoothLevel * 0.38;
          const workforcePulse = workforceHaloPulse + Math.sin(t * workforcePulseRate) * workforcePulseAmp;
          const combinedPulse = isWorkforceActive ? Math.max(voicePulse, workforcePulse) : voicePulse;
          core.scale.setScalar(combinedPulse);
          halo.scale.setScalar(combinedPulse * (1.12 + smoothLevel * 0.42));

          // Rotação dos elementos
          const effectiveRingSpeed = smoothSpeed * workforceRingSpeedMult;
          shell.rotation.y += 0.004 * effectiveRingSpeed;
          shell.rotation.x += 0.002 * effectiveRingSpeed;
          rings.forEach((r, i) => {
            r.rotation.z += (0.003 + i * 0.002) * effectiveRingSpeed * (i % 2 ? -1 : 1);
          });
          particles.rotation.y -= 0.0008 * smoothSpeed;

          // Transição de cor: workforce tem prioridade quando ativo
          const targetColor = isWorkforceActive
            ? workforceTargetColor
            : s === "thinking"
              ? colorAccent
              : s === "speaking"
                ? colorSpeaking
                : s === "listening"
                  ? colorListening
                  : colorPrimary;

          coreMat.color.lerp(targetColor, 0.08);
          haloMat.color.lerp(targetColor, 0.06);

          // Ajusta opacidade do halo baseado no estado da workforce
          haloMat.opacity = workforceHaloOpacity * (0.5 + smoothLevel * 0.5);

          renderer.render(scene, camera);
          raf = requestAnimationFrame(tick);
        };

        // Pausa automática quando a aba está em background para economia de GPU/CPU
        const onVisibilityChange = () => {
          if (typeof document !== "undefined" && document.hidden) {
            if (raf) {
              cancelAnimationFrame(raf);
              raf = 0;
            }
          } else if (!raf) {
            clock.start();
            tick();
          }
        };

        if (typeof document !== "undefined") {
          document.addEventListener("visibilitychange", onVisibilityChange);
        }

        tick();

        cleanup = () => {
          if (typeof document !== "undefined") {
            document.removeEventListener("visibilitychange", onVisibilityChange);
          }
          if (raf) cancelAnimationFrame(raf);
          ro.disconnect();

          // Higiene Estrita de Memória Three.js: liberação de recursos GPU e geometrias
          scene.traverse((obj) => {
            if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
              if (obj.geometry) obj.geometry.dispose();
              if (obj.material) {
                if (Array.isArray(obj.material)) {
                  obj.material.forEach((m) => m.dispose());
                } else {
                  obj.material.dispose();
                }
              }
            }
          });

          renderer.dispose();
          renderer.forceContextLoss();
          if (renderer.domElement.parentElement === el) {
            el.removeChild(renderer.domElement);
          }
        };
      })
      .catch(() => {
        setWebglSupported(false);
      });

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  if (!webglSupported) {
    // Fallback gracioso para ambientes headless/jsdom
    const isWorkforceActive = !["idle", "queued", "disconnected"].includes(workforceState);
    const color =
      isWorkforceActive
        ? workforceState === "awaiting_approval"
          ? "#f2a93b"
          : workforceState === "verification"
            ? "#22d3ee"
            : workforceState === "completed"
              ? "#22c55e"
              : workforceState === "failed"
                ? "#ef4444"
                : workforceState === "cancelled"
                  ? "#6b7280"
                  : workforceState === "unknown"
                    ? "#f59e0b"
                    : workforceState === "running"
                      ? "#3fd6f0"
                      : workforceState === "queued"
                        ? "#3fd6f0"
                        : "#6b7280"
        : state === "thinking"
          ? "#f2a93b"
          : state === "speaking"
            ? "#38bdf8"
            : state === "listening"
              ? "#22d3ee"
              : "#3fd6f0";

    const label = isWorkforceActive
      ? workforceLabel || workforceState.replace(/_/g, " ")
      : state;

    return (
      <div
        className="flex h-full w-full items-center justify-center p-6"
        aria-label={`Jarvis 3D avatar (fallback) - ${label}`}
        role="img"
      >
        <div
          className="relative flex items-center justify-center rounded-full transition-all duration-300"
          style={{
            width: "120px",
            height: "120px",
            background: `radial-gradient(circle, ${color}33 0%, transparent 70%)`,
            border: `1px solid ${color}66`,
          }}
        >
          <div
            className="h-10 w-10 rounded-full animate-pulse"
            style={{ backgroundColor: color, boxShadow: `0 0 24px ${color}` }}
          />
          {workforceLabel && (
            <div
              className="absolute bottom-[-20px] left-1/2 -translate-x-1/2 text-xs font-mono text-muted-foreground whitespace-nowrap"
              aria-live="polite"
            >
              {workforceLabel}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mount}
      className="h-full w-full"
      aria-label="Jarvis 3D avatar"
      role="img"
      data-state={state}
      data-workforce-state={workforceState}
      data-workforce-label={workforceLabel || ""}
      data-connected={String(connected)}
    />
  );
}
