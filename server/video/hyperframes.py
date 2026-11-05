"""
Wrapper Python para Hyperframes (HeyGen) — HTML-to-Video pipeline.
Referência: https://github.com/heygen-com/hyperframes
"""

import asyncio
import json
import os
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional, List, Dict, Any, Optional
from enum import Enum
from jinja2 import Environment, FileSystemLoader, select_autoescape


class RenderFormat(str, Enum):
    MP4 = "mp4"
    WEBM = "webm"
    GIF = "gif"


@dataclass
class HyperframesBlock:
    """Um bloco de conteúdo Hyperframes."""
    type: str  # data-chart, avatar, text-to-speech, b-roll, etc.
    props: Dict[str, Any]
    id: Optional[str] = None


@dataclass
class HyperframesTemplate:
    """Template Hyperframes com blocos."""
    name: str
    blocks: List[Dict[str, Any]]
    metadata: Dict[str, Any] = field(default_factory=dict)


@dataclass
class RenderResult:
    """Resultado de uma renderização."""
    success: bool
    output_path: Optional[str] = None
    file_size: Optional[int] = None
    duration: Optional[float] = None
    error: Optional[str] = None
    logs: Optional[str] = None


class HyperframesRenderer:
    """
    Wrapper para Hyperframes (HeyGen) — HTML-to-Video pipeline.

    Features:
    - Render HTML templates para vídeo via CLI Hyperframes
    - Templates Jinja2 para geração dinâmica
    - Blocos: data-chart, avatar, text-to-speech, b-roll
    - Renderização assíncrona com progresso
    - Suporte a múltiplos formatos (MP4, WebM, GIF)
    """

    def __init__(
        self,
        templates_dir: Optional[str] = None,
        output_dir: Optional[str] = None,
        hyperframes_cli: str = "hyperframes"
    ):
        self.templates_dir = Path(templates_dir or Path(__file__).parent / "hyperframes_templates")
        self.output_dir = Path(output_dir or tempfile.gettempdir()) / "hyperframes_output"
        self.hyperframes_cli = os.environ.get("HYPERFRAMES_CLI", "hyperframes")
        self.output_dir.mkdir(parents=True, exist_ok=True)

        # Configura Jinja2 para templates
        self.jinja_env = Environment(
            loader=FileSystemLoader(str(self.templates_dir)),
            autoescape=select_autoescape(['html', 'xml']),
            trim_blocks=True,
            lstrip_blocks=True
        )

        # Cria diretório de templates se não existir
        self.templates_dir.mkdir(parents=True, exist_ok=True)

    def _check_hyperframes(self) -> bool:
        """Verifica se Hyperframes CLI está disponível."""
        try:
            result = subprocess.run(
                [self.hyperframes_cli, "--version"],
                capture_output=True,
                text=True,
                timeout=10
            )
            return result.returncode == 0
        except Exception:
            return False

    async def check_availability(self) -> bool:
        """Verifica se Hyperframes está disponível."""
        try:
            proc = await asyncio.create_subprocess_exec(
                self.hyperframes_cli, "--version",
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
        for file in self.templates_dir.glob("*.html"):
            templates.append(file.stem)
        return templates

    def get_template(self, name: str) -> Optional[str]:
        """Obtém conteúdo de um template."""
        template_path = self.templates_dir / f"{name}.html"
        if template_path.exists():
            return template_path.read_text(encoding="utf-8")
        return None

    def save_template(self, name: str, content: str) -> bool:
        """Salva um template."""
        try:
            (self.templates_dir / f"{name}.html").write_text(content, encoding="utf-8")
            return True
        except Exception as e:
            print(f"Erro ao salvar template: {e}")
            return False

    def render_template(self, template_name: str, data: Dict[str, Any]) -> str:
        """Renderiza template Jinja2 com dados."""
        try:
            template = self.jinja_env.get_template(f"{template_name}.html")
            return template.render(**data)
        except Exception as e:
            raise ValueError(f"Erro ao renderizar template {template_name}: {e}")

    def create_html_file(self, template_name: str, data: Dict[str, Any], output_path: Optional[str] = None) -> str:
        """Renderiza template e salva como arquivo HTML."""
        html_content = self.render_template(template_name, data)

        if output_path is None:
            output_path = self.output_dir / f"render_{uuid.uuid4().hex[:8]}.html"

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(html_content, encoding="utf-8")

        return str(output_path)

    # ==================== RENDERIZAÇÃO ====================

    async def render_to_video(
        self,
        html_path: str,
        output_path: Optional[str] = None,
        format: str = "mp4",
        width: int = 1920,
        height: int = 1080,
        fps: int = 30,
        quality: str = "high",
        timeout: int = 300
    ) -> RenderResult:
        """
        Renderiza arquivo HTML para vídeo usando Hyperframes CLI.

        Args:
            html_path: Caminho do arquivo HTML
            output_path: Caminho de saída (opcional)
            format: Formato de saída (mp4, webm, gif)
            width: Largura do vídeo
            height: Altura do vídeo
            fps: Frames por segundo
            quality: Qualidade (low, medium, high, ultra)
            timeout: Timeout em segundos

        Returns:
            RenderResult com caminho do arquivo de saída
        """
        if not self._check_hyperframes():
            return RenderResult(success=False, error="Hyperframes CLI não encontrado")

        if output_path is None:
            output_path = self.output_dir / f"render_{uuid.uuid4().hex[:8]}.{format}"

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Constrói comando Hyperframes
        cmd = [
            "hyperframes", "render",
            "--input", str(html_path),
            "--output", str(output_path),
            "--format", format,
            "--width", str(width),
            "--height", str(height),
            "--fps", str(fps),
            "--quality", quality
        )

        try:
            start_time = asyncio.get_event_loop().time()
            proc = await asyncio.create_subprocess_exec(
                *["hyperframes", "render",
                  "--input", str(html_path),
                  "--output", str(output_path),
                  "--format", format,
                  "--width", str(width),
                  "--height", str(height),
                  "--fps", str(fps),
                  "--quality", "high"],
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )

            try:
                stdout, stderr = await asyncio.wait_for(
                    proc.communicate(),
                    timeout=timeout
                )
            except asyncio.TimeoutError:
                proc.kill()
                await proc.wait()
                return RenderResult(
                    success=False,
                    error=f"Timeout após {timeout}s",
                    logs=stderr.decode() if stderr else ""
                )

            duration = asyncio.get_event_loop().time() - start_time

            if proc.returncode != 0:
                error_msg = stderr.decode() if stderr else "Erro desconhecido"
                return RenderResult(
                    success=False,
                    error=f"Hyperframes error: {error_msg}",
                    logs=stderr.decode() if stderr else ""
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

    async def render_from_template(
        self,
        template_name: str,
        data: Dict[str, Any],
        output_path: Optional[str] = None,
        **render_kwargs
    ) -> RenderResult:
        """
        Renderiza template para vídeo em uma única chamada.

        Args:
            template_name: Nome do template (sem .html)
            data: Dados para renderizar o template
            output_path: Caminho de saída (opcional)
            **render_kwargs: Argumentos adicionais para render_to_video

        Returns:
            RenderResult
        """
        # Renderiza template para HTML temporário
        with tempfile.NamedTemporaryFile(mode='w', suffix='.html', delete=False) as f:
            html_content = self.render_template(template_name, {"data": data, **data})
            f.write(html_content)
            html_path = f.name

        try:
            return await self.render_to_video(html_path, **render_kwargs)
        finally:
            try:
                os.unlink(html_path)
            except:
                pass

    async def render_from_html_string(
        self,
        html_content: str,
        output_path: Optional[str] = None,
        **render_kwargs
    ) -> RenderResult:
        """Renderiza HTML string direto para vídeo."""
        with tempfile.NamedTemporaryFile(mode='w', suffix='.html', delete=False) as f:
            f.write(html_content)
            html_path = f.name

        try:
            return await self.render_to_video(html_path, output_path, **render_kwargs)
        finally:
            try:
                os.unlink(html_path)
            except:
                pass

    # ==================== BLOCOS PRÉ-DEFINIDOS ====================

    def create_chart_block(
        self,
        chart_type: str,  # line, bar, pie, area, scatter
        data: List[Dict[str, Any]],
        x_key: str,
        y_keys: List[str],
        title: str = "",
        colors: Optional[List[str]] = None,
        width: int = 800,
        height: int = 400
    ) -> Dict[str, Any]:
        """Cria bloco de gráfico de dados."""
        return {
            "type": "data-chart",
            "props": {
                "chartType": chart_type,
                "data": data,
                "xKey": x_key,
                "yKeys": y_keys,
                "title": title,
                "colors": colors or ["#3B82F6", "#EF4444", "#10B981", "#F59E0B", "#8B5CF6"],
                "width": width,
                "height": height
            }
        }

    def create_avatar_block(
        self,
        avatar_id: str,
        text: str,
        voice: str = "pt-BR-FranciscaNeural",
        language: str = "pt-BR",
        style: str = "natural"
    ) -> Dict[str, Any]:
        """Cria bloco de avatar falante."""
        return {
            "type": "avatar",
            "props": {
                "avatarId": avatar_id,
                "text": text,
                "voice": voice,
                "language": language,
                "style": style
            }
        }

    def create_text_to_speech_block(
        self,
        text: str,
        voice: str = "pt-BR-FranciscaNeural",
        language: str = "pt-BR",
        speed: float = 1.0
    ) -> Dict[str, Any]:
        """Cria bloco de text-to-speech."""
        return {
            "type": "text-to-speech",
            "props": {
                "text": text,
                "voice": voice,
                "language": language,
                "speed": speed
            }
        }

    def create_broll_block(
        self,
        video_url: str,
        start_time: float = 0,
        end_time: Optional[float] = None,
        fit: str = "cover"
    ) -> Dict[str, Any]:
        """Cria bloco de B-roll (vídeo de apoio)."""
        return {
            "type": "b-roll",
            "props": {
                "videoUrl": video_url,
                "startTime": start_time,
                "endTime": end_time,
                "fit": fit
            }
        }

    def create_text_block(
        self,
        text: str,
        style: str = "title",  # title, subtitle, body, caption
        animation: str = "fade-in"
    ) -> Dict[str, Any]:
        """Cria bloco de texto animado."""
        return {
            "type": "text",
            "props": {
                "text": text,
                "style": style,
                "animation": animation
            }
        }

    def create_image_block(
        self,
        image_url: str,
        alt: str = "",
        animation: str = "zoom-in",
        fit: str = "cover"
    ) -> Dict[str, Any]:
        """Cria bloco de imagem."""
        return {
            "type": "image",
            "props": {
                "src": image_url,
                "alt": alt,
                "animation": animation,
                "fit": fit
            }
        }

    # ==================== TEMPLATES PRÉ-DEFINIDOS ====================

    def get_builtin_templates(self) -> Dict[str, str]:
        """Retorna templates embutidos."""
        return {
            "executive_report": self._get_executive_report_template(),
            "data_report": self._get_data_report_template(),
            "status_video": self._get_status_video_template(),
            "onboarding": self._get_onboarding_template(),
            "architecture_diagram": self._get_architecture_diagram_template(),
        }

    def _get_executive_report_template(self) -> str:
        return '''<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>{{ data.title }}</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 40px; background: #f8fafc; }
        .container { max-width: 1200px; margin: 0 auto; background: white; border-radius: 12px; padding: 40px; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1); }
        .header { text-align: center; margin-bottom: 40px; padding-bottom: 20px; border-bottom: 2px solid #e2e8f0; }
        .title { font-size: 32px; font-weight: 700; color: #1e293b; margin: 0; }
        .subtitle { font-size: 18px; color: #64748b; margin: 8px 0 0; }
        .meta { display: flex; justify-content: center; gap: 24px; margin-top: 16px; font-size: 14px; color: #64748b; }
        .section { margin: 40px 0; }
        .section-title { font-size: 20px; font-weight: 600; color: #1e293b; margin-bottom: 16px; display: flex; align-items: center; gap: 8px; }
        .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin: 20px 0; }
        .kpi-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; text-align: center; }
        .kpi-value { font-size: 28px; font-weight: 700; color: #1e293b; }
        .kpi-label { font-size: 13px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; margin-top: 4px; }
        .chart-container { background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; margin: 20px 0; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1 class="title">{{ data.title }}</h1>
            <p class="subtitle">{{ data.subtitle }}</p>
            <div class="meta">
                <span>{{ data.period }}</span>
                <span>{{ data.author }}</span>
            </div>
        </div>

        {% if data.kpis %}
        <div class="section">
            <h2 class="section-title">📊 Indicadores Principais</h2>
            <div class="kpi-grid">
                {% for kpi in data.kpis %}
                <div class="kpi-card">
                    <div class="kpi-value">{{ kpi.value }}</div>
                    <div class="kpi-label">{{ kpi.label }}</div>
                </div>
                {% endfor %}
            </div>
        </div>
        {% endif %}

        {% if data.charts %}
        <div class="section">
            <h2 class="section-title">📈 Gráficos</h2>
            {% for chart in data.charts %}
            <div class="chart-container">
                <h3 style="margin: 0 0 12px; font-size: 16px; color: #334155;">{{ chart.title }}</h3>
                <div id="chart-{{ loop.index }}"></div>
            </div>
            {% endfor %}
        </div>
        {% endif %}

        {% if data.insights %}
        <div class="section">
            <h2 class="section-title">💡 Insights</h2>
            <ul style="margin: 0; padding-left: 20px;">
                {% for insight in data.insights %}
                <li style="margin: 8px 0; color: #334155;">{{ insight }}</li>
                {% endfor %}
            </ul>
        </div>
        {% endif %}

        <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #e2e8f0; text-align: center; color: #94a3b8; font-size: 12px;">
            Gerado automaticamente por J.A.R.V.I.S. em {{ generated_at }}
        </div>
    </div>
</body>
</html>'''

    def _get_data_report_template(self) -> str:
        return '''<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>{{ data.title }}</title>
    <style>
        body { font-family: 'JetBrains Mono', 'Fira Code', monospace; margin: 0; padding: 20px; background: #0f172a; color: #e2e8f0; }
        .container { max-width: 1400px; margin: 0 auto; }
        .header { text-align: center; margin-bottom: 40px; border-bottom: 1px solid #1e293b; padding-bottom: 20px; }
        .title { font-size: 28px; font-weight: 600; color: #f8fafc; margin: 0; font-family: 'Space Grotesk', sans-serif; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; margin: 30px 0; }
        .card { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 24px; }
        .card-title { font-size: 12px; text-transform: uppercase; letter-spacing: 0.1em; color: #64748b; margin-bottom: 8px; }
        .metric { font-size: 36px; font-weight: 700; color: #f8fafc; font-family: 'JetBrains Mono', monospace; }
        .chart-wrap { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 20px; margin: 20px 0; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1 class="title">{{ data.title }}</h1>
            <p style="color: #64748b; margin: 8px 0 0;">{{ data.subtitle }}</p>
        </div>
        <div class="grid">
            {% for metric in data.metrics %}
            <div class="card">
                <div class="card-title">{{ metric.label }}</div>
                <div class="metric">{{ metric.value }}</div>
            </div>
            {% endfor %}
        </div>
        {% if data.charts %}
        <div style="margin-top: 40px;">
            {% for chart in data.charts %}
            <div class="chart-wrap">
                <h3 style="margin: 0 0 16px; color: #94a3b8; font-size: 14px;">{{ chart.title }}</h3>
                <div id="chart-{{ loop.index }}"></div>
            </div>
            {% endfor %}
        </div>
        {% endif %}
    </div>
</body>
</html>'''

    def _get_status_video_template(self) -> str:
        return '''<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Status do Sistema</title>
    <style>
        body { font-family: 'JetBrains Mono', monospace; margin: 0; padding: 20px; background: #000; color: #0f0; font-size: 14px; }
        .container { max-width: 800px; margin: 0 auto; }
        .header { color: #0f0; border-bottom: 1px solid #0f0; padding-bottom: 10px; margin-bottom: 20px; }
        .section { margin: 20px 0; }
        .metric { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #111; }
        .metric:last-child { border-bottom: none; }
        .label { color: #8f8; }
        .value { color: #0f0; font-weight: bold; }
        .ok { color: #0f0; }
        .warn { color: #ff0; }
        .error { color: #f00; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">⚡ J.A.R.V.I.S. STATUS - {{ data.timestamp }}</div>
        {% for section in data.sections %}
        <div class="section">
            <div style="color: #8f8; margin-bottom: 10px;">{{ section.title }}</div>
            {% for metric in section.metrics %}
            <div class="metric">
                <span class="label">{{ metric.label }}</span>
                <span class="value {{ metric.status }}">{{ metric.value }}</span>
            </div>
            {% endfor %}
        </div>
        {% endfor %}
    </div>
</body>
</html>'''

    def _get_onboarding_template(self) -> str:
        return '''<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Onboarding - {{ data.user_name }}</title>
    <style>
        body { font-family: system-ui, sans-serif; margin: 0; padding: 40px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); min-height: 100vh; display: flex; align-items: center; justify-content: center; }
        .card { background: white; border-radius: 16px; padding: 40px; max-width: 500px; margin: 0 auto; box-shadow: 0 20px 40px rgba(0,0,0,0.1); }
        .avatar { width: 100px; height: 100px; border-radius: 50%; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); margin: 0 auto 20px; display: flex; align-items: center; justify-content: center; color: white; font-size: 40px; font-weight: bold; }
        h1 { text-align: center; color: #1e293b; margin: 0 0 8px; }
        .subtitle { text-align: center; color: #64748b; margin-bottom: 30px; }
        .steps { display: flex; flex-direction: column; gap: 12px; }
        .step { display: flex; align-items: center; gap: 12px; padding: 12px 16px; background: #f8fafc; border-radius: 8px; }
        .step-num { width: 28px; height: 28px; border-radius: 50%; background: #667eea; color: white; display: flex; align-items: center; justify-content: center; font-weight: 600; flex-shrink: 0; }
        .step-text { color: #334155; }
    </style>
</head>
<body>
    <div class="card">
        <div class="avatar">{{ data.user_name[0].upper() }}</div>
        <h1>Bem-vindo, {{ data.user_name }}!</h1>
        <p class="subtitle">{{ data.welcome_message }}</p>
        <div class="steps">
            {% for step in data.steps %}
            <div class="step">
                <div class="step-num">{{ loop.index }}</div>
                <span class="step-text">{{ step }}</span>
            </div>
            {% endfor %}
        </div>
    </div>
</body>
</html>'''

    def _get_architecture_diagram_template(self) -> str:
        return '''<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>{{ data.title }}</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <script src="https://unpkg.com/@mermaid-js/mermaid@10/dist/mermaid.min.js"></script>
    <script>mermaid.initialize({ startOnLoad: true, theme: 'dark', themeVariables: { primaryColor: '#6366f1', primaryTextColor: '#f8fafc', primaryBorderColor: '#4f46e5', lineColor: '#4f46e5' } });</script>
</head>
<body class="bg-slate-900 text-slate-100 min-h-screen flex items-center justify-center p-8">
    <div class="max-w-6xl w-full">
        <div class="mb-8 text-center">
            <h1 class="text-3xl font-bold text-white mb-2">{{ data.title }}</h1>
            <p class="text-slate-400">{{ data.description }}</p>
        </div>
        <div class="bg-slate-800/50 border border-slate-700 rounded-xl p-6">
            <div class="mermaid">
{{ data.mermaid }}
            </div>
        </div>
        <div class="mt-6 text-center text-sm text-slate-500">
            Gerado em {{ data.generated_at }} • J.A.R.V.I.S. Architecture
        </div>
    </div>
</body>
</html>'''


# Funções de conveniência
async def render_video_from_template(
    template_name: str,
    data: Dict[str, Any],
    output_path: str,
    **kwargs
) -> RenderResult:
    """Renderiza template para vídeo."""
    renderer = HyperframesRenderer()
    return await renderer.render_from_template(template_name, data, output_path)


async def render_html_to_video(
    html_content: str,
    output_path: str,
    **kwargs
) -> RenderResult:
    """Renderiza HTML string para vídeo."""
    renderer = HyperframesRenderer()
    return await renderer.render_from_html_string(html_content, output_path)


# Templates prontos para uso rápido
TEMPLATES = {
    "executive_report": "executive_report",
    "data_report": "data_report",
    "status_video": "status_video",
    "onboarding": "onboarding",
    "architecture": "architecture_diagram",
}