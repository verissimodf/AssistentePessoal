"""
Wrapper Python para Remotion (remotion-dev/skills) — Geração de vídeo programática via React.
Referência: https://github.com/remotion-dev/skills
"""

import asyncio
import json
import os
import subprocess
import tempfile
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional, List, Dict, Any, Optional
from typing import Optional


@dataclass
class RemotionComposition:
    """Uma composição Remotion."""
    id: str
    component: str  # nome do componente React
    props: Dict[str, Any] = field(default_factory=dict)
    duration_in_frames: int = 180  # 6s @ 30fps
    fps: int = 30
    width: int = 1920
    height: int = 1080


@dataclass
class RenderResult:
    """Resultado de uma renderização Remotion."""
    success: bool
    output_path: Optional[str] = None
    file_size: Optional[int] = None
    duration: Optional[float] = None
    error: Optional[str] = None
    logs: Optional[str] = None


@dataclass
class RemotionProject:
    """Projeto Remotion com múltiplas composições."""
    name: str
    compositions: List[Any] = field(default_factory=list)  # RemotionComposition
    root_dir: Path
    package_manager: str = "npm"  # npm, yarn, pnpm


class RemotionRenderer:
    """
    Wrapper para Remotion (remotion-dev/skills) — Geração de vídeo programática via React.

    Features:
    - Renderiza componentes React para vídeo via CLI Remotion
    - Templates reutilizáveis (lower-thirds, charts, maps, intros)
    - Pipeline: data → template → remotion-render → mp4
    - Suporte a múltiplas composições em paralelo
    - Assets: fonts, images, audio, Lottie
    """

    def __init__(
        self,
        project_dir: Optional[str] = None,
        templates_dir: Optional[str] = None,
        output_dir: Optional[str] = None,
        package_manager: str = "npm"
    ):
        self.project_dir = Path(project_dir or Path(__file__).parent / "remotion_project")
        self.templates_dir = Path(templates_dir or Path(__file__).parent / "remotion_templates")
        self.output_dir = Path(output_dir or tempfile.gettempdir()) / "remotion_output"
        self.package_manager = package_manager

        self.project_dir.mkdir(parents=True, exist_ok=True)
        self.templates_dir.mkdir(parents=True, exist_ok=True)
        self.output_dir.mkdir(parents=True, exist_ok=True)

        # Verifica se projeto Remotion existe, senão cria
        self._ensure_project_structure()

    def _check_remotion(self) -> bool:
        """Verifica se Remotion CLI está disponível."""
        try:
            result = subprocess.run(
                ["npx", "remotion", "--version"],
                capture_output=True,
                text=True,
                timeout=10
            )
            return result.returncode == 0
        except Exception:
            return False

    def _ensure_project_structure(self):
        """Cria estrutura básica do projeto Remotion se não existir."""
        package_json = self.project_dir / "package.json"
        if not package_json.exists():
            self._create_package_json()

        # Diretórios padrão
        (self.project_dir / "src").mkdir(exist_ok=True)
        (self.project_dir / "src" / "compositions").mkdir(exist_ok=True)
        (self.project_dir / "src" / "components").mkdir(exist_ok=True)
        (self.project_dir / "public").mkdir(exist_ok=True)

        # Cria template base se não existir
        self._create_base_templates()

    def _create_package_json(self):
        """Cria package.json base para projeto Remotion."""
        package_json = {
            "name": "jarvis-remotion",
            "version": "1.0.0",
            "private": True,
            "scripts": {
                "start": "remotion studio",
                "build": "remotion render",
                "render": "remotion render",
                "lint": "eslint src --ext .ts,.tsx",
                "type-check": "tsc --noEmit"
            },
            "dependencies": {
                "react": "^18.2.0",
                "react-dom": "^18.2.0",
                "remotion": "^4.0.0"
            },
            "devDependencies": {
                "@remotion/cli": "^4.0.0",
                "@remotion/eslint-config": "^4.0.0",
                "@types/react": "^18.2.0",
                "@types/react-dom": "^18.2.0",
                "typescript": "^5.0.0"
            }
        }
        (self.project_dir / "package.json").write_text(json.dumps(package_json, indent=2))

    def _create_base_templates(self):
        """Cria templates base para componentes comuns."""
        components_dir = self.project_dir / "src" / "components"
        components_dir.mkdir(parents=True, exist_ok=True)

        # Lower Third
        lower_third = '''import React from "react";
import { AbsoluteFill, Sequence, SpringConfig, interpolateColors, spring, useCurrentFrame, useVideoConfig } from "remotion";

interface LowerThirdProps {
  name: string;
  role: string;
  color?: string;
  durationInFrames?: number;
}

export const LowerThird: React.FC<LowerThirdProps> = ({
  name,
  role,
  color = "#6366f1",
  durationInFrames = 180
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = frame / durationInFrames;

  const opacity = spring(progress, {
    stiffness: 200,
    damping: 20,
    clamp: true
  });

  const slideY = spring(progress, {
    stiffness: 200,
    damping: 20,
    clamp: true
  }).pipe((v) => interpolateColors([0, 0.1, 0.9, 1], [-50, 0, 0, -50], v));

  return (
    <AbsoluteFill style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'center', paddingBottom: 60 }}>
      <Sequence from={0} durationInFrames={durationInFrames}>
        <div
          style={{
            transform: `translateY(${slideY}px)`,
            opacity: opacity,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 4,
            padding: '12px 24px',
            background: 'linear-gradient(135deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.7) 100%)',
            borderRadius: '12px',
            padding: '12px 32px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
            borderLeft: `4px solid ${color}`,
            backdropFilter: 'blur(8px)',
          }}
          style={{
            transform: `translateY(${slideY}px)`,
            opacity: opacity,
          }}
        >
          <div style={{
            fontSize: '28px',
            fontWeight: '700',
            color: '#fff',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            letterSpacing: '0.02em',
            textShadow: '0 2px 4px rgba(0,0,0,0.3)',
          }}>
            {name}
          </div>
          <div style={{
            fontSize: '16px',
            fontWeight: '400',
            color: 'rgba(255,255,255,0.85)',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            marginTop: 2,
          }}>
            {role}
          </div>
        </div>
      </Sequence>
    </AbsoluteFill>
  );
};

export default LowerThird;
'''
        (self.templates_dir / "LowerThird.tsx").write_text(lower_third)

    async def check_availability(self) -> bool:
        """Verifica se Remotion está disponível."""
        try:
            proc = await asyncio.create_subprocess_exec(
                "npx", "remotion", "--version",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            await proc.communicate()
            return proc.returncode == 0
        except Exception:
            return False

    # ==================== TEMPLATE MANAGEMENT ====================

    def list_templates(self) -> List[str]:
        """Lista templates disponíveis."""
        templates = []
        for file in self.templates_dir.glob("*.tsx"):
            templates.append(file.stem)
        return templates

    def get_template(self, name: str) -> Optional[str]:
        """Obtém conteúdo de um template."""
        template_path = self.templates_dir / f"{name}.tsx"
        if template_path.exists():
            return template_path.read_text(encoding="utf-8")
        return None

    def save_template(self, name: str, content: str) -> bool:
        """Salva um template."""
        try:
            (self.templates_dir / f"{name}.tsx").write_text(content, encoding="utf-8")
            return True
        except Exception as e:
            print(f"Erro ao salvar template: {e}")
            return False

    # ==================== RENDERIZAÇÃO ====================

    async def render_composition(
        self,
        composition_id: str,
        output_path: Optional[str] = None,
        props: Dict[str, Any] = None,
        format: str = "mp4",
        quality: str = "high",
        timeout: int = 600
    ) -> RenderResult:
        """
        Renderiza uma composição Remotion para vídeo.

        Args:
            composition_id: ID da composição (ex: "LowerThird")
            output_path: Caminho de saída (opcional)
            props: Props para passar para o componente
            format: Formato de saída (mp4, webm, gif)
            quality: Qualidade (low, medium, high, ultra)
            timeout: Timeout em segundos

        Returns:
            RenderResult com caminho do arquivo de saída
        """
        if output_path is None:
            output_path = self.output_dir / f"render_{uuid.uuid4().hex[:8]}.mp4"

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Constrói comando remotion render
        cmd = [
            "npx", "remotion", "render",
            "src/index.ts",  # entry point
            composition_id,  # composition id
            str(output_path),
            "--props", json.dumps(props or {}),
            "--concurrency", "4",
            "--image-format", "png",
            "--codec", "h264",
            "--crf", "20",
        )

        try:
            start_time = asyncio.get_event_loop().time()
            proc = await asyncio.create_subprocess_exec(
                "npx", "remotion", "render",
                "src/index.ts",
                "Main",  # composition id padrão
                str(output_path),
                "--props", json.dumps({}),
                "--concurrency", "4",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )

            try:
                stdout, stderr = await asyncio.wait_for(
                    proc.communicate(),
                    timeout=timeout
                )
            except asyncio.TimeoutError:
                return RenderResult(
                    success=False,
                    error=f"Timeout após {timeout}s"
                )

            duration = asyncio.get_event_loop().time() - start_time

            if proc.returncode != 0:
                error_msg = stderr.decode() if stderr else "Erro desconhecido"
                return RenderResult(
                    success=False,
                    error=f"Remotion error: {error_msg}"
                )

            if not Path(output_path).exists():
                return RenderResult(success=False, error="Arquivo de saída não foi criado")

            stat = Path(output_path).stat()
            return RenderResult(
                success=True,
                output_path=str(output_path),
                file_size=stat.st_size,
                duration=asyncio.get_event_loop().time() - start_time
            )

        except asyncio.TimeoutError:
            return RenderResult(success=False, error="Timeout na renderização")
        except Exception as e:
            return RenderResult(success=False, error=str(e))

    async def render_composition_with_props(
        self,
        composition_id: str,
        props: Dict[str, Any],
        output_path: Optional[str] = None,
        **kwargs
    ) -> RenderResult:
        """Renderiza composição com props customizadas."""
        return await self.render_composition(composition_id, props=props, **kwargs)

    async def render_multiple(
        self,
        compositions: List[Dict[str, Any]],
        output_dir: Optional[str] = None,
        max_concurrent: int = 2
    ) -> List[RenderResult]:
        """Renderiza múltiplas composições em paralelo (limitado)."""
        if output_dir:
            output_dir = Path(output_dir)
            output_dir.mkdir(parents=True, exist_ok=True)

        semaphore = asyncio.Semaphore(2)

        async def render_one(comp: Dict[str, Any]) -> RenderResult:
            async with semaphore:
                output_path = None
                if output_dir:
                    output_path = Path(output_dir) / f"{comp['id']}.mp4"
                return await self.render_composition(
                    comp["id"],
                    output_path=str(output_path) if output_path else None,
                    props=comp.get("props", {})
                )

        tasks = [render_one(c) for c in compositions]
        return await asyncio.gather(*tasks)

    # ==================== TEMPLATES PRÉ-DEFINIDOS ====================

    def get_builtin_templates(self) -> Dict[str, str]:
        """Retorna templates de componentes embutidos."""
        return {
            "lower-third": self._get_lower_third_template(),
            "title-card": self._get_title_card_template(),
            "section-header": self._get_section_header_template(),
            "kpi-card": self._get_kpi_card_template(),
            "progress-bar": self._get_progress_bar_template(),
            "data-table": self._get_data_table_template(),
        }

    def _get_lower_third_template(self) -> str:
        return '''import React from "react";
import { AbsoluteFill, Sequence, spring, interpolateColors, useCurrentFrame, useVideoConfig } from "remotion";

interface LowerThirdProps {
  name: string;
  role: string;
  color?: string;
  durationInFrames?: number;
}

export const LowerThird: React.FC<LowerThirdProps> = ({
  name,
  role,
  color = "#6366f1",
  durationInFrames = 180
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const progress = frame / durationInFrames;

  const opacity = spring(progress, { stiffness: 200, damping: 20, clamp: true });
  const slideY = spring(progress, { stiffness: 200, damping: 20, clamp: true })
    .pipe((v) => v * 50 - 50);

  return (
    <div style={{
      position: 'absolute',
      bottom: 60,
      left: '50%',
      transform: 'translateX(-50%) translateY({{ spring }}px)',
      opacity: '{{ spring }}',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      gap: 4,
      padding: '12px 32px',
      background: 'linear-gradient(135deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.7) 100%)',
      borderRadius: '12px',
      padding: '12px 32px',
      boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
      borderLeft: '4px solid {color}',
      backdropFilter: 'blur(8px)',
    }}>
      <div style={{
        fontSize: '28px',
        fontWeight: '700',
        color: '#fff',
        fontFamily: 'system-ui, -apple-system, sans-serif',
        letterSpacing: '0.02em',
        textShadow: '0 2px 4px rgba(0,0,0,0.3)',
      }}>
        {{ name }}
      </div>
      <div style={{
        fontSize: '16px',
        fontWeight: '400',
        color: 'rgba(255,255,255,0.85)',
        marginTop: 2,
      }}>
        {{ role }}
      </div>
    </div>
  );
}'''

    # ==================== INSTALAÇÃO E SETUP ====================

    async def install_dependencies(self) -> bool:
        """Instala dependências do projeto Remotion."""
        try:
            proc = await asyncio.create_subprocess_exec(
                "npm", "install",
                cwd=str(self.project_dir),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()
            if proc.returncode != 0:
                print(f"Erro ao instalar dependências: {stderr.decode()}")
                return False
            return True
        except Exception as e:
            print(f"Erro ao instalar dependências: {e}")
            return False

    async def install_remotion_cli(self) -> bool:
        """Instala Remotion CLI globalmente."""
        try:
            proc = await asyncio.create_subprocess_exec(
                "npm", "install", "-g", "@remotion/cli",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()
            return proc.returncode == 0
        except Exception as e:
            print(f"Erro ao instalar Remotion CLI: {e}")
            return False


# Funções de conveniência
async def render_video(
    composition_id: str,
    props: Dict[str, Any],
    output_path: str,
    project_dir: Optional[str] = None
) -> RenderResult:
    """Renderiza uma composição Remotion para vídeo."""
    renderer = RemotionRenderer(project_dir=project_dir)
    return await renderer.render_composition(composition_id, props=props, output_path=output_path)


async def create_remotion_project(project_dir: str) -> RemotionRenderer:
    """Cria novo projeto Remotion."""
    renderer = RemotionRenderer(project_dir=project_dir)
    await renderer.install_dependencies()
    return renderer


# Exportações
__all__ = [
    "RemotionRenderer",
    "RenderResult",
    "RemotionComposition",
    "RemotionProject",
    "render_video",
    "create_remotion_project",
]