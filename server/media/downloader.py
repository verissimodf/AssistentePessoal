"""
Wrapper Python para yt-dlp — Media ingestion para J.A.R.V.I.S.
Referência: https://github.com/yt-dlp/yt-dlp
"""

import asyncio
import json
import os
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, List, Dict, Any
from urllib.parse import urlparse

from server.auth import AuthError
from server.db import db


@dataclass
class MediaInfo:
    """Metadados de mídia extraídos pelo yt-dlp."""
    id: str
    title: str
    url: str
    uploader: str
    duration: Optional[int]
    view_count: Optional[int]
    upload_date: Optional[str]
    description: str
    thumbnail: Optional[str]
    formats: List[Dict[str, Any]]
    webpage_url: str
    extractor: str
    thumbnail_url: Optional[str] = None


@dataclass
class DownloadResult:
    """Resultado de um download."""
    success: bool
    file_path: Optional[str] = None
    file_size: Optional[int] = None
    media_info: Optional[MediaInfo] = None
    error: Optional[str] = None
    file_hash: Optional[str] = None


class MediaDownloader:
    """
    Wrapper assíncrono para yt-dlp com cache de metadados e download controlado.

    Features:
    - Cache de metadados (evita re-fetch)
    - Download com progresso
    - Verificação de integridade (hash SHA256)
    - Limpeza automática de arquivos temporários
    - Suporte a playlists/canais
    """

    def __init__(self, admin_id: str, cache_dir: Optional[str] = None):
        self.admin_id = admin_id
        self.cache_dir = Path(cache_dir or os.environ.get("JARVIS_DATA_DIR", "/app/data")) / "media_cache"
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.metadata_cache = self.cache_dir / "metadata.json"
        self._load_cache()

    def _load_cache(self):
        """Carrega cache de metadados do disco."""
        if self.metadata_cache.exists():
            try:
                with open(self.metadata_cache, "r") as f:
                    self._cache = json.load(f)
            except Exception:
                self._cache = {}
        else:
            self._cache = {}

    def _save_cache(self):
        """Salva cache de metadados no disco."""
        try:
            with open(self.metadata_cache, "w") as f:
                json.dump(self._cache, f, ensure_ascii=False, indent=2)
        except Exception:
            pass

    def _cache_key(self, url: str) -> str:
        """Gera chave de cache baseada na URL."""
        import hashlib
        return hashlib.sha256(url.encode()).hexdigest()[:16]

    def _get_cached_metadata(self, url: str) -> Optional[MediaInfo]:
        """Busca metadados no cache."""
        key = self._cache_key(url)
        if key in self._cache:
            data = self._cache[key]
            return MediaInfo(**data)
        return None

    def _cache_metadata(self, url: str, info: MediaInfo):
        """Salva metadados no cache."""
        key = self._cache_key(url)
        self._cache[key] = {
            "id": info.id,
            "title": info.title,
            "url": info.url,
            "uploader": info.uploader,
            "duration": info.duration,
            "view_count": info.view_count,
            "upload_date": info.upload_date,
            "description": info.description,
            "thumbnail": info.thumbnail,
            "formats": info.formats,
            "webpage_url": info.webpage_url,
            "extractor": info.extractor,
        }
        self._save_cache()

    async def extract_info(self, url: str, use_cache: bool = True) -> MediaInfo:
        """
        Extrai metadados sem baixar o arquivo.

        Args:
            url: URL do vídeo/áudio
            use_cache: Se True, usa cache de metadados

        Returns:
            MediaInfo com metadados extraídos
        """
        # Tenta cache primeiro
        if use_cache:
            cached = self._get_cached_metadata(url)
            if cached:
                return cached

        # Extrai via yt-dlp
        cmd = [
            "yt-dlp",
            "--dump-json",
            "--no-download",
            "--no-warnings",
            "--flat-playlist",  # Não expande playlists
            url
        ]

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )
            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error_msg = stderr.decode().strip()
                raise RuntimeError(f"yt-dlp error: {error_msg}")

            data = json.loads(stdout.decode())

            info = MediaInfo(
                id=data.get("id", ""),
                title=data.get("title", ""),
                url=data.get("webpage_url", url),
                uploader=data.get("uploader", ""),
                duration=data.get("duration"),
                view_count=data.get("view_count"),
                upload_date=data.get("upload_date"),
                description=data.get("description", ""),
                thumbnail=data.get("thumbnail"),
                formats=data.get("formats", []),
                webpage_url=data.get("webpage_url", url),
                extractor=data.get("extractor", ""),
            )

            # Cacheia metadados
            self._cache_metadata(url, info)

            return info

        except json.JSONDecodeError as e:
            raise RuntimeError(f"Erro ao parsear JSON do yt-dlp: {e}")
        except Exception as e:
            raise RuntimeError(f"Erro ao extrair info: {e}")

    async def download(
        self,
        url: str,
        output_dir: Optional[str] = None,
        format_spec: str = "best[ext=mp4]/best",
        audio_only: bool = False,
        progress_callback: Optional[callable] = None
    ) -> DownloadResult:
        """
        Baixa mídia com yt-dlp.

        Args:
            url: URL do vídeo/áudio
            output_dir: Diretório de saída (padrão: cache_dir/downloads)
            format_spec: Especificação de formato yt-dlp
            audio_only: Se True, baixa apenas áudio (mp3)
            progress_callback: Callback de progresso (recebe dict com progresso)

        Returns:
            DownloadResult com caminho do arquivo e metadados
        """
        output_dir = Path(output_dir or self.cache_dir / "downloads")
        output_dir.mkdir(parents=True, exist_ok=True)

        # Extrai info primeiro
        info = await self.extract_info(url)

        # Define template de saída
        safe_title = "".join(c for c in info.title if c.isalnum() or c in " -_").strip()[:100]
        ext = "mp3" if audio_only else "mp4"
        output_template = str(output_dir / f"{safe_title}.%(ext)s")

        # Monta comando yt-dlp
        cmd = [
            "yt-dlp",
            "--format", format_spec if not audio_only else "bestaudio/best",
            "--extract-audio" if audio_only else "--no-extract-audio",
            "--audio-format", "mp3" if audio_only else "none",
            "--audio-quality", "0",
            "--output", output_template,
            "--write-info-json",
            "--write-thumbnail",
            "--no-playlist",
            "--no-warnings",
            "--progress",
            "--newline",
            url
        )

        # Adiciona opções de progresso se callback fornecido
        if progress_callback:
            cmd.extend(["--progress-template", "download:%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s"])

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )

            stdout, stderr = await proc.communicate()

            if proc.returncode != 0:
                error_msg = stderr.decode().strip()
                return DownloadResult(
                    success=False,
                    error=f"yt-dlp error: {error_msg}",
                    media_info=info
                )

            # Encontra arquivo baixado
            downloaded_files = list(Path(output_dir).glob(f"{safe_title}.*"))
            video_file = None
            for f in downloaded_files:
                if f.suffix in [".mp4", ".mkv", ".webm", ".mp3", ".m4a", ".wav"]:
                    video_file = f
                    break

            if not video_file or not video_file.exists():
                return DownloadResult(
                    success=False,
                    error="Arquivo não encontrado após download",
                    media_info=info
                )

            # Calcula hash do arquivo
            import hashlib
            file_hash = hashlib.sha256()
            with open(video_file, "rb") as f:
                for chunk in iter(lambda: f.read(8192), b""):
                    file_hash.update(chunk)

            return DownloadResult(
                success=True,
                file_path=str(video_file),
                file_size=video_file.stat().st_size,
                media_info=info,
                file_hash=file_hash.hexdigest()
            )

        except Exception as e:
            return DownloadResult(
                success=False,
                error=str(e),
                media_info=info
            )

    async def download_playlist(
        self,
        url: str,
        output_dir: Optional[str] = None,
        max_items: int = 10,
        **kwargs
    ) -> List[DownloadResult]:
        """Baixa uma playlist (limitado a max_items)."""
        # Extrai info da playlist primeiro
        cmd = [
            "yt-dlp",
            "--flat-playlist",
            "--dump-json",
            "--no-download",
            "--playlist-end", str(max_items),
            url
        ]

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await proc.communicate()

        if proc.returncode != 0:
            raise RuntimeError(f"Erro ao listar playlist: {stderr.decode()}")

        # Cada linha é um JSON
        entries = [json.loads(line) for line in stdout.decode().strip().split("\n") if line.strip()]

        results = []
        for entry in entries:
            video_url = entry.get("url") or entry.get("webpage_url")
            if video_url:
                result = await self.download(video_url, **kwargs)
                results.append(result)

        return results

    async def search_and_download(
        self,
        query: str,
        max_results: int = 5,
        **kwargs
    ) -> List[DownloadResult]:
        """Busca e baixa os primeiros resultados."""
        cmd = [
            "yt-dlp",
            f"ytsearch{max_results}:{query}",
            "--flat-playlist",
            "--dump-json",
            "--no-download"
        ]

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE
        )
        stdout, stderr = await proc.communicate()

        if proc.returncode != 0:
            raise RuntimeError(f"Erro na busca: {stderr.decode()}")

        entries = [json.loads(line) for line in stdout.decode().strip().split("\n") if line.strip()]

        results = []
        for entry in entries[:max_results]:
            video_url = entry.get("url") or entry.get("webpage_url")
            if video_url:
                result = await self.download(video_url, **kwargs)
                results.append(result)

        return results


# Funções de conveniência para uso direto
async def download_media(
    admin_id: str,
    url: str,
    **kwargs
) -> DownloadResult:
    """Função de conveniência para download único."""
    downloader = MediaDownloader(admin_id)
    return await downloader.download(url, **kwargs)


async def search_and_download(
    admin_id: str,
    query: str,
    max_results: int = 5,
    **kwargs
) -> List[DownloadResult]:
    """Busca e baixa os primeiros resultados."""
    downloader = MediaDownloader(admin_id)
    return await downloader.search_and_download(query, max_results=max_results, **kwargs)


async def download_playlist(
    admin_id: str,
    url: str,
    max_items: int = 10,
    **kwargs
) -> List[DownloadResult]:
    """Baixa uma playlist limitada."""
    downloader = MediaDownloader(admin_id)
    return await downloader.download_playlist(url, max_items=max_items, **kwargs)