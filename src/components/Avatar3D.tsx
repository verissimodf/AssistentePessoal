import { useEffect, useRef, useState } from "react";

export type AvatarState = "idle" | "listening" | "thinking" | "speaking";

export interface Avatar3DProps {
  state: AvatarState;
  level?: number;
  audioLevel?: number;
}

/**
 * Kayla Human 3D Avatar (Three.js WebGL with ARKit-style Morph Targets & Spectral Lip-Sync).
 * Supports real-time jaw/mouth modulation, periodic eye blinking, idle breathing motion,
 * on-demand FPS throttling, and graceful SSR/headless fallback.
 */
export function Avatar3D({ state, level = 0, audioLevel }: Avatar3DProps) {
  const mount = useRef<HTMLDivElement>(null);
  const stateRef = useRef(state);
  const levelRef = useRef(audioLevel !== undefined ? audioLevel : level);
  const [webglSupported, setWebglSupported] = useState(true);

  stateRef.current = state;
  levelRef.current = audioLevel !== undefined ? audioLevel : level;

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    let disposeRenderer = () => {};

    import("three")
      .then((THREE) => {
        if (disposed || !mount.current) return;
        const el = mount.current;

        // Paleta Kayla: base ciano tecnológico com acentos dourados e azuis
        const colorPrimary = new THREE.Color("#3fd6f0");
        const colorAccent = new THREE.Color("#f2a93b");
        const colorListening = new THREE.Color("#22d3ee");
        const colorSpeaking = new THREE.Color("#38bdf8");
        const colorSkin = new THREE.Color("#e2e8f0");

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

        disposeRenderer = () => {
          try {
            renderer.dispose();
            renderer.forceContextLoss();
          } catch {
            /* Contexto já limpo */
          }
          if (renderer.domElement.parentElement === el) {
            el.removeChild(renderer.domElement);
          }
        };

        if (!renderer.getContext()) {
          disposeRenderer();
          setWebglSupported(false);
          return;
        }

        renderer.setPixelRatio(
          Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio : 1),
        );
        el.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
        camera.position.set(0, 0, 7.5);

        const rootGroup = new THREE.Group();
        scene.add(rootGroup);

        // --- Geometria Facial Esculpida com Blendshapes ARKit ---
        // Cabeça com anatomia de proporções estilizadas
        const headGeo = new THREE.SphereGeometry(1.4, 48, 48);
        headGeo.scale(1.0, 1.25, 1.05);

        // Morph Targets canônicos para Lip-Sync e Expressão
        const posAttr = headGeo.attributes["position"];
        if (!posAttr) throw new Error("Missing position attribute on head geometry");
        const vertexCount = posAttr.count;

        // 0: jawOpen (abertura de mandíbula e lábios)
        const jawOpenPos = new Float32Array(vertexCount * 3);
        // 1: mouthSmile (elevação dos cantos dos lábios)
        const mouthSmilePos = new Float32Array(vertexCount * 3);
        // 2: mouthPucker (projeção labial para consoantes)
        const mouthPuckerPos = new Float32Array(vertexCount * 3);
        // 3: eyeBlink (fechamento palpebral)
        const eyeBlinkPos = new Float32Array(vertexCount * 3);

        for (let i = 0; i < vertexCount; i++) {
          const x = posAttr.getX(i);
          const y = posAttr.getY(i);
          const z = posAttr.getZ(i);

          // Posições base
          jawOpenPos[i * 3] = x;
          jawOpenPos[i * 3 + 1] = y;
          jawOpenPos[i * 3 + 2] = z;

          mouthSmilePos[i * 3] = x;
          mouthSmilePos[i * 3 + 1] = y;
          mouthSmilePos[i * 3 + 2] = z;

          mouthPuckerPos[i * 3] = x;
          mouthPuckerPos[i * 3 + 1] = y;
          mouthPuckerPos[i * 3 + 2] = z;

          eyeBlinkPos[i * 3] = x;
          eyeBlinkPos[i * 3 + 1] = y;
          eyeBlinkPos[i * 3 + 2] = z;

          // Modulações na região da boca (y entre -0.7 e -0.1, z > 0.6)
          if (y < -0.15 && y > -0.8 && z > 0.4) {
            const mouthWeight = Math.max(0, 1.0 - Math.abs(x) * 1.5);
            // jawOpen puxa os vértices inferiores para baixo
            jawOpenPos[i * 3 + 1] = y - 0.35 * mouthWeight;
            jawOpenPos[i * 3 + 2] = z - 0.08 * mouthWeight;

            // mouthSmile expande horizontalmente e levanta cantos
            mouthSmilePos[i * 3] = x * (1.0 + 0.25 * mouthWeight);
            mouthSmilePos[i * 3 + 1] = y + 0.12 * mouthWeight;

            // mouthPucker projeta para a frente estreitando
            mouthPuckerPos[i * 3] = x * (1.0 - 0.3 * mouthWeight);
            mouthPuckerPos[i * 3 + 2] = z + 0.22 * mouthWeight;
          }

          // Modulações na região dos olhos (y entre 0.1 e 0.5, z > 0.8)
          if (y > 0.1 && y < 0.45 && z > 0.7 && Math.abs(x) > 0.25 && Math.abs(x) < 0.8) {
            eyeBlinkPos[i * 3 + 1] = y - 0.15;
          }
        }

        headGeo.morphAttributes.position = [
          new THREE.BufferAttribute(jawOpenPos, 3),
          new THREE.BufferAttribute(mouthSmilePos, 3),
          new THREE.BufferAttribute(mouthPuckerPos, 3),
          new THREE.BufferAttribute(eyeBlinkPos, 3),
        ];

        // Material translúcido holográfico estilizado
        const headMat = new THREE.MeshStandardMaterial({
          color: colorSkin,
          roughness: 0.25,
          metalness: 0.1,
          wireframe: false,
          transparent: true,
          opacity: 0.88,
        });

        const headMesh = new THREE.Mesh(headGeo, headMat);
        headMesh.morphTargetInfluences = [0, 0, 0, 0];
        rootGroup.add(headMesh);

        // Halo holográfico etéreo ao redor da cabeça
        const haloGeo = new THREE.IcosahedronGeometry(1.85, 2);
        const haloMat = new THREE.MeshBasicMaterial({
          color: colorPrimary,
          wireframe: true,
          transparent: true,
          opacity: 0.18,
        });
        const halo = new THREE.Mesh(haloGeo, haloMat);
        rootGroup.add(halo);

        // Anéis orbitais de presença (inspiração VTuber & Jarvis core)
        const ringGeo = new THREE.TorusGeometry(2.3, 0.012, 8, 120);
        const ringMat = new THREE.MeshBasicMaterial({
          color: colorPrimary,
          transparent: true,
          opacity: 0.4,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = Math.PI / 2.3;
        rootGroup.add(ring);

        // Olhos expressivos
        const eyeGeo = new THREE.SphereGeometry(0.18, 24, 24);
        const eyeMat = new THREE.MeshBasicMaterial({ color: colorPrimary });
        const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
        leftEye.position.set(-0.48, 0.22, 1.15);
        const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
        rightEye.position.set(0.48, 0.22, 1.15);
        rootGroup.add(leftEye, rightEye);

        // Iluminação de estúdio
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.7);
        const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
        keyLight.position.set(3, 4, 5);
        const rimLight = new THREE.PointLight(colorPrimary, 2.5, 12);
        rimLight.position.set(-3, 2, -2);
        scene.add(ambientLight, keyLight, rimLight);

        // Rastreamento suave do ponteiro
        let targetRotX = 0;
        let targetRotY = 0;
        const handleMouseMove = (ev: MouseEvent) => {
          const rect = el.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const x = (ev.clientX - rect.left) / rect.width - 0.5;
            const y = (ev.clientY - rect.top) / rect.height - 0.5;
            targetRotY = x * 0.45;
            targetRotX = y * 0.3;
          }
        };
        window.addEventListener("mousemove", handleMouseMove, { passive: true });

        // Redimensionamento
        const resize = () => {
          const w = el.clientWidth || 300;
          const h = el.clientHeight || 300;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h, false);
        };
        resize();
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
        ro?.observe(el);

        // Variáveis de controle de animação
        let reqId: number;
        let lastBlinkTime = 0;
        let isBlinking = false;
        let blinkProgress = 0;
        let lastFrameTime = performance.now();
        const clock = new THREE.Clock();

        const animate = () => {
          if (disposed) return;
          reqId = requestAnimationFrame(animate);

          // Pausa a renderização se a aba estiver oculta para economizar GPU
          if (typeof document !== "undefined" && document.hidden) return;

          const nowMs = performance.now();
          const currentState = stateRef.current;
          const targetFps = currentState === "idle" ? 25 : 60;
          const interval = 1000 / targetFps;

          if (nowMs - lastFrameTime < interval) return;
          lastFrameTime = nowMs;

          const delta = clock.getDelta();
          const elapsed = clock.getElapsedTime();

          // Respiração suave (idle breath)
          const breath = Math.sin(elapsed * 1.6) * 0.025;
          rootGroup.position.y = breath;

          // Rotação suave acompanhando o ponteiro
          rootGroup.rotation.y += (targetRotY - rootGroup.rotation.y) * 0.06;
          rootGroup.rotation.x += (targetRotX - rootGroup.rotation.x) * 0.06;
          halo.rotation.y = elapsed * 0.15;
          ring.rotation.z = elapsed * 0.2;

          // --- Lip-Sync Reativo à Fala ---
          const rawLvl = levelRef.current;
          const isSpeaking = currentState === "speaking";
          const isListening = currentState === "listening";
          const isThinking = currentState === "thinking";

          const targetJaw = isSpeaking ? Math.min(1.0, rawLvl * 1.8) : 0;
          const targetSmile = isSpeaking ? Math.min(0.4, rawLvl * 0.6) : isListening ? 0.3 : 0.1;
          const targetPucker = isSpeaking ? Math.sin(elapsed * 14) * 0.25 * rawLvl : 0;

          const influences = headMesh.morphTargetInfluences;
          if (influences) {
            // Suavização harmônica (damping) dos morph targets
            influences[0] = (influences[0] ?? 0) + (targetJaw - (influences[0] ?? 0)) * 0.25;
            influences[1] = (influences[1] ?? 0) + (targetSmile - (influences[1] ?? 0)) * 0.15;
            influences[2] = (influences[2] ?? 0) + (targetPucker - (influences[2] ?? 0)) * 0.2;

            // --- Piscar de Olhos Periódico Natural ---
            if (!isBlinking && elapsed - lastBlinkTime > 3.2 + Math.sin(elapsed) * 1.2) {
              isBlinking = true;
              blinkProgress = 0;
              lastBlinkTime = elapsed;
            }

            if (isBlinking) {
              blinkProgress += delta * 7.5; // ~130ms de duração
              const blinkVal = Math.sin(blinkProgress * Math.PI);
              influences[3] = Math.max(0, blinkVal);
              if (blinkProgress >= 1.0) {
                isBlinking = false;
                influences[3] = 0;
              }
            }
          }

          // --- Iluminação Dinâmica Conforme Estado da Kayla ---
          if (isListening) {
            rimLight.color.lerp(colorListening, 0.1);
            rimLight.intensity = 3.0 + Math.sin(elapsed * 6) * 0.8;
            headMat.color.lerp(colorListening, 0.05);
          } else if (isSpeaking) {
            rimLight.color.lerp(colorSpeaking, 0.1);
            rimLight.intensity = 2.8 + rawLvl * 2.2;
            headMat.color.lerp(colorSkin, 0.08);
          } else if (isThinking) {
            rimLight.color.lerp(colorAccent, 0.1);
            rimLight.intensity = 2.0 + Math.sin(elapsed * 4) * 0.6;
            headMat.color.lerp(colorAccent, 0.04);
          } else {
            rimLight.color.lerp(colorPrimary, 0.08);
            rimLight.intensity = 1.8;
            headMat.color.lerp(colorSkin, 0.06);
          }

          renderer.render(scene, camera);
        };

        animate();

        cleanup = () => {
          disposed = true;
          cancelAnimationFrame(reqId);
          window.removeEventListener("mousemove", handleMouseMove);
          ro?.disconnect();

          headGeo.dispose();
          headMat.dispose();
          haloGeo.dispose();
          haloMat.dispose();
          ringGeo.dispose();
          ringMat.dispose();
          eyeGeo.dispose();
          eyeMat.dispose();

          disposeRenderer();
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

  // Fallback gracioso para ambientes headless ou sem suporte a WebGL
  if (!webglSupported) {
    const color =
      state === "thinking"
        ? "#f2a93b"
        : state === "speaking"
          ? "#38bdf8"
          : state === "listening"
            ? "#22d3ee"
            : "#3fd6f0";

    return (
      <div
        className="flex h-full w-full items-center justify-center p-6"
        aria-label="Kayla — Jarvis 3D avatar (fallback)"
        role="img"
      >
        <div
          className="relative flex items-center justify-center rounded-full transition-all duration-300"
          style={{
            width: "140px",
            height: "140px",
            background: `radial-gradient(circle, ${color}33 0%, transparent 70%)`,
            border: `1px solid ${color}66`,
          }}
        >
          <div
            className="h-12 w-12 rounded-full animate-pulse"
            style={{ backgroundColor: color, boxShadow: `0 0 28px ${color}` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mount}
      className="h-full w-full"
      aria-label="Kayla — Jarvis 3D avatar"
      role="img"
      data-state={state}
    />
  );
}
