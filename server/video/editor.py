"""
Wrapper Python para video-use (browser-use/video-use) — Edição de vídeo via agente.
Referência: https://github.com/browser-use/video-use
"""

import asyncio
import json
import os
import subprocess
import tempfile
import shutil
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, List, Dict, Any, Optional
from enum import Enum


class EditOperation(str, Enum):
    """Tipos de operação de edição suportados."""
    CUT_SILENCE = "cut_silence"
    CREATE_HIGHLIGHTS = "create_highlights"
    ADD_SUBTITLES = "add_subtitles"
    CROP = "crop"
    RESIZE = "resize"
    CONCAT = "concat"
    TRIM = "trim"
    SPEED_UP = "speed_up"
    NORMALIZE_AUDIO = "normalize_audio"
    EXTRACT_AUDIO = "extract_audio"
    ADD_WATERMARK = "add_watermark"
    CREATE_CLIPS = "create_clips"


@dataclass
class EditAction:
    """Uma ação de edição individual."""
    operation: EditOperation
    params: Dict[str, Any]
    description: str = ""


@dataclass
class VideoProject:
    """Projeto de edição de vídeo."""
    id: str
    input_files: List[str]
    output_path: str
    actions: List[EditAction]
    metadata: Dict[str, Any]


@dataclass
class EditResult:
    """Resultado de uma operação de edição."""
    success: bool
    output_path: Optional[str] = None
    output_paths: Optional[List[str]] = None
    duration: Optional[float] = None
    file_size: Optional[int] = None
    error: Optional[str] = None
    logs: Optional[str] = None


class VideoEditor:
    """
    Wrapper para video-use (browser-use/video-use) — Edição de vídeo via linguagem natural
    e operações programáticas.

    Features:
    - Corte de silêncios automático
    - Criação de highlights
    - Legendas automáticas (integração futura com Whisper)
    - Corte, resize, concatenação
    - Pipeline: download → edit → output
    """

    def __init__(self, workspace_dir: Optional[str] = None):
        self.workspace_dir = Path(workspace_dir or tempfile.gettempdir()) / "jarvis_video"
        self.workspace_dir.mkdir(parents=True, exist_ok=True)
        self._check_dependencies()

    def _check_dependencies(self):
        """Verifica dependências necessárias (FFmpeg, video-use)."""
        # FFmpeg
        if not shutil.which("ffmpeg"):
            raise RuntimeError("FFmpeg não encontrado. Instale com: apt install ffmpeg")

        # video-use - verifica se skill está instalada
        video_use_path = Path.home() / ".claude" / "skills" / "video-use"
        if not video_use_path.exists():
            print("[video-editor] Aviso: video-use skill não encontrado em ~/.claude/skills/video-use")

    async def execute_ffmpeg(self, args: List[str], input_files: List[str] = None) -> subprocess.CompletedProcess:
        """Executa comando FFmpeg com tratamento de erro."""
        cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"] + args

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                raise RuntimeError(f"FFmpeg error: {error}")

            return subprocess.CompletedProcess(
                args, proc.returncode,
                stdout.decode() if stdout else "",
                stderr.decode() if stderr else ""
            )
        except Exception as e:
            raise RuntimeError(f"Erro ao executar FFmpeg: {e}")

    # ==================== OPERAÇÕES BÁSICAS ====================

    async def cut_silence(
        self,
        input_path: str,
        output_path: str,
        silence_threshold: float = -35.0,
        min_silence_duration: float = 0.5,
        keep_silence: float = 0.1
    ) -> EditResult:
        """
        Remove silêncios de um vídeo/áudio.

        Args:
            input_path: Arquivo de entrada
            output_path: Arquivo de saída
            silence_threshold: Threshold de silêncio em dB (padrão -35dB)
            min_silence_duration: Duração mínima de silêncio para cortar (segundos)
            keep_silence: Silêncio a manter antes/depois de cada corte (segundos)
        """
        import hashlib

        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Filtro FFmpeg para detecção e remoção de silêncio
        filter_complex = (
            f"silenceremove=start_periods=1:start_threshold={silence_threshold}dB:"
            f"start_duration={min_silence_duration}:"
            f"detection=peak:start_silence={keep_silence},"
            f"silenceremove=stop_periods=-1:stop_threshold={silence_threshold}dB:"
            f"stop_duration={min_silence_duration}:stop_silence={keep_silence}"
        )

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-af", filter_complex,
                "-c:v", "copy",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(
                success=True,
                output_path=str(output_path),
                file_size=stat.st_size,
                duration=await self._get_duration(output_path)
            )

        except Exception as e:
            return EditResult(success=False, error=str(e))

    async def create_highlights(
        self,
        input_path: str,
        output_dir: str,
        segment_duration: float = 30.0,
        overlap: float = 2.0,
        max_clips: int = 10
    ) -> EditResult:
        """
        Cria highlights automáticos de um vídeo longo.

        Args:
            input_path: Vídeo de entrada
            output_dir: Diretório de saída para os clips
            segment_duration: Duração de cada clip (segundos)
            overlap: Sobreposição entre clips (segundos)
            max_clips: Número máximo de clips
        """
        output_dir = Path(output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)

        # Primeiro, obtém duração do vídeo
        duration = await self._get_duration(input_path)
        if not duration:
            return EditResult(success=False, error="Não foi possível obter duração do vídeo")

        # Calcula pontos de corte
        clips = []
        start = 0.0
        clip_count = 0

        while start < duration and clip_count < max_clips:
            end = min(start + segment_duration, duration)
            clip_duration = end - start

            if clip_duration < 5:  # Muito curto
                break

            output_path = Path("highlights") / f"highlight_{clip_count:03d}.mp4"

            result = await self.trim(
                input_path,
                str(output_dir / f"highlight_{clip_count:03d}.mp4"),
                start,
                end
            )

            if result.success:
                clips.append(str(output_dir / f"highlight_{clip_count:03d}.mp4"))
                clip_count += 1
            else:
                break

            start = end - overlap

        return EditResult(
            success=len(clips) > 0,
            output_paths=clips,
            error=None if clips else "Nenhum clip gerado"
        )

    async def trim(
        self,
        input_path: str,
        output_path: str,
        start_time: float,
        end_time: float
    ) -> EditResult:
        """Corta um segmento do vídeo."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        duration = end_time - start_time

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y",
                "-ss", str(start_time),
                "-i", str(input_path),
                "-t", str(duration),
                "-c", "copy",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(
                success=True,
                output_path=str(output_path),
                file_size=stat.st_size,
                duration=duration
            )

        except Exception as e:
            return EditResult(success=False, error=str(e))

    async def add_subtitles(
        self,
        input_path: str,
        output_path: str,
        subtitle_file: str,
        font_size: int = 24,
        font_color: str = "white",
        outline_color: str = "black",
        outline_width: int = 2
    ) -> EditResult:
        """Adiciona legendas (SRT/ASS) ao vídeo."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Filtro de legenda
        subtitle_filter = (
            f"subtitles={subtitle_file}:"
            f"force_style='Fontsize={font_size},"
            f"PrimaryColour=&H{self._hex_to_ass(font_color)},"
            f"OutlineColour=&H{self._hex_to_ass(outline_color)},"
            f"Outline={outline_width}'"
        )

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-vf", subtitle_filter,
                "-c:a", "copy",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(success=True, output_path=str(output_path), file_size=stat.st_size)

        except Exception as e:
            return EditResult(success=False, error=str(e))

    async def resize(
        self,
        input_path: str,
        output_path: str,
        width: int,
        height: int,
        keep_aspect: bool = True
    ) -> EditResult:
        """Redimensiona vídeo mantendo aspect ratio opcional."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        if keep_aspect:
            scale_filter = f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2"
        else:
            scale_filter = f"scale={width}:{height}"

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-vf", scale_filter,
                "-c:a", "copy",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(success=True, output_path=str(output_path), file_size=stat.st_size)

        except Exception as e:
            return EditResult(success=False, error=str(e))

    async def concat_videos(
        self,
        input_paths: List[str],
        output_path: str
    ) -> EditResult:
        """Concatena múltiplos vídeos (precisam ter mesmo codec/resolução)."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Cria arquivo de lista para concatenação
        with tempfile.NamedTemporaryFile(mode='w', suffix='.txt', delete=False) as f:
            for path in input_paths:
                f.write(f"file '{path}'\n")
            list_file = f.name

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y",
                "-f", "concat",
                "-safe", "0",
                "-i", list_file,
                "-c", "copy",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(success=True, output_path=str(output_path), file_size=stat.st_size)

        finally:
            try:
                os.unlink(list_file)
            except:
                pass

    async def extract_audio(
        self,
        input_path: str,
        output_path: str,
        format: str = "mp3",
        bitrate: str = "192k"
    ) -> EditResult:
        """Extrai áudio do vídeo."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-vn", "-acodec", "libmp3lame" if format == "mp3" else "copy",
                "-ab", bitrate,
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(success=True, output_path=str(output_path), file_size=stat.st_size)

        except Exception as e:
            return EditResult(success=False, error=str(e))

    async def speed_up(
        self,
        input_path: str,
        output_path: str,
        speed: float = 2.0
    ) -> EditResult:
        """Altera velocidade do vídeo (speed > 1 = mais rápido, < 1 = mais lento)."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        # Filtro de velocidade (afeta vídeo e áudio)
        video_filter = f"setpts={1/speed}*PTS"
        audio_filter = f"atempo={speed}"

        try:
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-filter_complex", f"[0:v]{video_filter}[v];[0:a]{audio_filter}[a]",
                "-map", "[v]", "-map", "[a]",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(success=True, output_path=str(output_path), file_size=stat.st_size)

        except Exception as e:
            return EditResult(success=False, error=str(e))

    async def normalize_audio(
        self,
        input_path: str,
        output_path: str,
        target_loudness: float = -16.0  # LUFS
    ) -> EditResult:
        """Normaliza loudness do áudio (EBU R128)."""
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        try:
            # Dois passos: análise + normalização
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-af", f"loudnorm=I={target_loudness}:TP=-1.5:LRA=11:print_format=json",
                "-f", "null", "-",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            # Parseia JSON do loudnorm para segundo passo
            try:
                import re
                json_match = re.search(r'\{.*\}', stderr.decode())
                if json_match:
                    measured = json.loads(json_match.group())
                    measured_i = measured.get("input_i", -16.0)
                    measured_tp = measured.get("input_tp", -1.5)
                    measured_lra = measured.get("input_lra", 11.0)
                    measured_thresh = measured.get("input_thresh", -16.0)
                else:
                    measured_i, measured_tp, measured_lra, measured_thresh = -16.0, -1.5, 11.0, -16.0
            except:
                measured_i, measured_tp, measured_lra, measured_thresh = -16.0, -1.5, 11.0, -16.0

            # Segundo passo: aplica normalização
            filter_str = (
                f"loudnorm=I=-16:TP=-1.5:LRA=11:"
                f"measured_I={measured_i}:measured_TP={measured_tp}:"
                f"measured_LRA={measured_lra}:measured_thresh={measured_thresh}:"
                f"linear=true:print_format=summary"
            )

            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-y", "-i", str(input_path),
                "-af", filter_str,
                "-c:v", "copy",
                str(output_path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error = stderr.decode().strip()
                return EditResult(success=False, error=f"FFmpeg error: {error}")

            stat = Path(output_path).stat()
            return EditResult(success=True, output_path=str(output_path), file_size=stat.st_size)

        except Exception as e:
            return EditResult(success=False, error=str(e))

    # ==================== EXECUÇÃO DE PLANOS ====================

    async def execute_plan(self, plan: List[EditAction], input_path: str, output_dir: str) -> List[EditResult]:
        """
        Executa uma lista de ações de edição em sequência.

        Args:
            plan: Lista de ações de edição
            input_path: Arquivo de entrada inicial
            output_dir: Diretório para arquivos intermediários/finais

        Returns:
            Lista de resultados de cada etapa
        """
        results = []
        current_input = input_path
        Path(output_dir).mkdir(parents=True, exist_ok=True)

        for i, action in enumerate(plan):
            output_path = Path(f"step_{i}_{action.operation.value}.mp4")

            if action.operation == EditOperation.CUT_SILENCE:
                result = await self.cut_silence(
                    current_input, str(output_dir / f"step_{i}_silence.mp4"),
                    **action.params
                )
            elif action.operation == EditOperation.TRIM:
                result = await self.trim(
                    current_input, str(output_dir / f"step_{i}_trim.mp4"),
                    action.params.get("start", 0),
                    action.params.get("end", 0)
                )
            elif action.operation == EditOperation.CROP:
                result = await self.crop(
                    current_path, str(output_dir / f"step_{i}_crop.mp4"),
                    **action.params
                )
            elif action.operation == EditOperation.RESIZE:
                result = await self.resize(
                    current_input, str(output_dir / f"step_{i}_resize.mp4"),
                    **action.params
                )
            elif action.operation == EditOperation.SPEED_UP:
                result = await self.speed_up(
                    current_input, str(output_dir / f"step_{i}_speed.mp4"),
                    **action.params
                )
            elif action.operation == EditOperation.NORMALIZE_AUDIO:
                result = await self.normalize_audio(
                    current_path, str(output_dir / f"step_{i}_normalized.mp4"),
                    **action.params
                )
            else:
                result = EditResult(success=False, error=f"Operação não suportada: {action.operation}")

            results.append(result)

            if result.success and result.output_path:
                current_input = result.output_path
            else:
                break  # Para no primeiro erro

        return results

    # ==================== HELPERS ====================

    async def _get_duration(self, path: str) -> Optional[float]:
        """Obtém duração do vídeo em segundos."""
        try:
            proc = await asyncio.create_subprocess_exec(
                "ffprobe", "-v", "error",
                "-show_entries", "format=duration",
                "-of", "default=noprint_wrappers=1:nokey=1",
                str(path),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, _ = await proc.communicate()
            return float(stdout.decode().strip())
        except:
            return None

    def _hex_to_ass(self, hex_color: str) -> str:
        """Converte hex color para formato ASS (BBGGRR)."""
        hex_color = hex_color.lstrip('#')
        if len(hex_color) == 6:
            r, g, b = hex_color[0:2], hex_color[2:4], hex_color[4:6]
            return f"&H{b}{g}{r}&"
        return "&HFFFFFF&"  # branco padrão


# Funções de conveniência
async def edit_video(
    input_path: str,
    operations: List[Dict[str, Any]],
    output_dir: str
) -> List[EditResult]:
    """Função de conveniência para executar plano de edição."""
    editor = VideoEditor()
    actions = [EditOperation(op["operation"], op.get("params", {})) for op in operations]
    return await VideoEditor().execute_plan(operations, input_path, output_dir)


async def quick_cut_silence(input_path: str, output_path: str, **kwargs) -> EditResult:
    """Remove silêncios rapidamente."""
    editor = VideoEditor()
    return await editor.cut_silence(input_path, output_path, **kwargs)


async def quick_highlights(input_path: str, output_dir: str, **kwargs) -> EditResult:
    """Cria highlights automaticamente."""
    editor = VideoEditor()
    return await editor.create_highlights(input_path, output_dir, **kwargs)


async def quick_trim(input_path: str, output_path: str, start: float, end: float) -> EditResult:
    """Corta segmento rapidamente."""
    editor = VideoEditor()
    return await editor.trim(input_path, output_path, start, end)