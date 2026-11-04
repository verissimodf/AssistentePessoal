#!/usr/bin/env python3
"""
Computer Use Service — Desktop Automation via at-spi2/pyautogui
Runs in sandboxed container with X11/Wayland access
Comunicação via Unix socket JSON lines
"""

import os
import json
import base64
import asyncio
import socket
import threading
import time
import traceback
from pathlib import Path
from typing import Dict, List, Any, Optional
from dataclasses import dataclass, asdict

# Configurações
SOCKET_PATH = os.environ.get("COMPUTER_USE_SOCKET", "/run/computer-use/computer-use.sock")
DISPLAY = os.environ.get("DISPLAY", ":0")
XAUTHORITY = os.environ.get("XAUTHORITY", "/tmp/.Xauthority")

# Configuração do display
os.environ["DISPLAY"] = DISPLAY
if os.path.exists(XAUTHORITY):
    os.environ["XAUTHORITY"] = XAUTHORITY

# Imports condicionais para at-spi2/pyautogui
try:
    import pyautogui
    pyautogui.FAILSAFE = True  # Canto superior esquerdo = abort
    pyautogui.PAUSE = 0.1  # Pausa entre ações
    PYAUTOGUI_AVAILABLE = True
except ImportError:
    PYAUTOGUI_AVAILABLE = False
    print("WARNING: pyautogui not available")

try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
    ATTSPi_AVAILABLE = True
except ImportError:
    ATTSPi_AVAILABLE = False
    print("WARNING: at-spi2 not available")

try:
    import PIL.Image
    import PIL.ImageGrab
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False
    print("WARNING: PIL/Pillow not available")

# Configurações de segurança
pyautogui.FAILSAFE = True
MAX_SCREENSHOT_SIZE = 5_000_000
ACTION_TIMEOUT = 30  # seconds

@dataclass
class ActionResult:
    success: bool
    type: str
    result: Any = None
    error: str = ""
    duration_ms: float = 0

def screenshot() -> ActionResult:
    """Captura screenshot da tela"""
    start = time.time()
    try:
        if not PIL_AVAILABLE:
            return ActionResult(False, "screenshot", error="PIL not available")

        img = PIL.ImageGrab.grab()
        # Redimensiona se muito grande
        max_dim = 1920
        if img.width > max_dim or img.height > max_dim:
            img.thumbnail((max_dim, max_dim))

        # Converte para base64
        import io
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        data = base64.b64encode(buf.getvalue()).decode()

        if len(data) > 5_000_000:
            return ActionResult(False, "screenshot", error="Screenshot too large")

        return ActionResult(
            True, "screenshot",
            result={"width": img.width, "height": img.height, "data": data},
            duration_ms=(time.time() - start) * 1000
        )
    except Exception as e:
        return ActionResult(False, "screenshot", error=str(e), duration_ms=(time.time() - start) * 1000)

def click(x: int, y: int, button: str = "left") -> ActionResult:
    """Clique em coordenadas"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "click", error="pyautogui not available")

        pyautogui.click(x, y, button=button)
        return ActionResult(True, "click", result={"x": x, "y": y, "button": button},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "click", error=str(e), duration_ms=(time.time() - start) * 1000)

def double_click(x: int, y: int, button: str = "left") -> ActionResult:
    """Duplo clique"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "double_click", error="pyautogui not available")

        pyautogui.doubleClick(x, y, button=button)
        return ActionResult(True, "double_click", result={"x": x, "y": y, "button": button},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "double_click", error=str(e), duration_ms=(time.time() - start) * 1000)

def right_click(x: int, y: int) -> ActionResult:
    """Clique direito"""
    return click(x, y, "right")

def drag(x: int, y: int, end_x: int, end_y: int, button: str = "left", duration: float = 0.5) -> ActionResult:
    """Arrasta do ponto (x,y) para (end_x, end_y)"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "drag", error="pyautogui not available")

        pyautogui.dragTo(end_x, end_y, duration=duration, button=button)
        return ActionResult(True, "drag",
                           result={"start_x": x, "start_y": y, "end_x": end_x, "end_y": end_y, "button": button},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "drag", error=str(e), duration_ms=(time.time() - start) * 1000)

def type_text(text: str, interval: float = 0.05) -> ActionResult:
    """Digita texto"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "type", error="pyautogui not available")

        if len(text) > 10000:
            return ActionResult(False, "type", error="Text too long (max 10000 chars)")

        pyautogui.write(text, interval=interval)
        return ActionResult(True, "type", result={"length": len(text)},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "type", error=str(e), duration_ms=(time.time() - start) * 1000)

def key_press(key: str) -> ActionResult:
    """Pressiona uma tecla"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "key", error="pyautogui not available")

        pyautogui.press(key)
        return ActionResult(True, "key", result={"key": key},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "key", error=str(e), duration_ms=(time.time() - start) * 1000)

def hotkey(*keys) -> ActionResult:
    """Pressiona combinação de teclas (hotkey)"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "hotkey", error="pyautogui not available")

        pyautogui.hotkey(*keys)
        return ActionResult(True, "hotkey", result={"keys": list(keys)},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "hotkey", error=str(e), duration_ms=(time.time() - start) * 1000)

def scroll(amount: int, x: int = None, y: int = None) -> ActionResult:
    """Scroll do mouse"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "scroll", error="pyautogui not available")

        if x is not None and y is not None:
            pyautogui.moveTo(x, y)

        pyautogui.scroll(amount)
        return ActionResult(True, "scroll", result={"amount": amount},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "scroll", error=str(e), duration_ms=(time.time() - start) * 1000)

def move_mouse(x: int, y: int, duration: float = 0.2) -> ActionResult:
    """Move o mouse para coordenadas"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "move", error="pyautogui not available")

        pyautogui.moveTo(x, y, duration=duration)
        return ActionResult(True, "move", result={"x": x, "y": y},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "move", error=str(e), duration_ms=(time.time() - start) * 1000)

def get_position() -> ActionResult:
    """Obtém posição atual do mouse"""
    start = time.time()
    try:
        if not PYAUTOGUI_AVAILABLE:
            return ActionResult(False, "position", error="pyautogui not available")

        x, y = pyautogui.position()
        return ActionResult(True, "position", result={"x": x, "y": y},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "position", error=str(e), duration_ms=(time.time() - start) * 1000)

def wait_action(ms: int) -> ActionResult:
    """Aguarda tempo especificado"""
    start = time.time()
    try:
        if ms > 30000:
            return ActionResult(False, "wait", error="Max wait is 30000ms")

        time.sleep(ms / 1000.0)
        return ActionResult(True, "wait", result={"waited_ms": ms},
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "wait", error=str(e), duration_ms=(time.time() - start) * 1000)

def get_text_at_position(x: int = None, y: int = None) -> ActionResult:
    """Tenta obter texto na posição via OCR (requer tesseract)"""
    start = time.time()
    try:
        # Placeholder para OCR - requer tesseract instalado
        return ActionResult(False, "get_text", error="OCR not implemented - requires tesseract",
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "get_text", error=str(e), duration_ms=(time.time() - start) * 1000)

def find_image(template_base64: str, confidence: float = 0.8) -> ActionResult:
    """Encontra imagem na tela (template matching)"""
    start = time.time()
    try:
        # Placeholder - requer OpenCV
        return ActionResult(False, "find_image", error="Template matching not implemented - requires OpenCV",
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "find_image", error=str(e), duration_ms=(time.time() - start) * 1000)

def find_text(text: str) -> ActionResult:
    """Encontra texto na tela via OCR"""
    start = time.time()
    try:
        # Placeholder - requer tesseract
        return ActionResult(False, "find_text", error="Text search not implemented - requires tesseract",
                           duration_ms=(time.time() - start) * 1000)
    except Exception as e:
        return ActionResult(False, "find_text", error=str(e), duration_ms=(time.time() - start) * 1000)

# Mapeamento de ações
ACTION_HANDLERS = {
    "screenshot": lambda a: screenshot(),
    "click": lambda a: click(a.get("x", 0), a.get("y", 0), a.get("button", "left")),
    "double_click": lambda a: double_click(a.get("x", 0), a.get("y", 0), a.get("button", "left")),
    "right_click": lambda a: right_click(a.get("x", 0), a.get("y", 0)),
    "drag": lambda a: drag(a["x"], a["y"], a["end_x"], a["end_y"], a.get("button", "left")),
    "type": lambda a: type_text(a["text"]),
    "key": lambda a: key_press(a["key"]),
    "hotkey": lambda a: hotkey(*a["keys"]),
    "scroll": lambda a: scroll(a["amount"], a.get("x"), a.get("y")),
    "move": lambda a: move_mouse(a["x"], a["y"]),
    "position": lambda a: get_position(),
    "wait": lambda a: wait_action(a["ms"]),
    "get_text": lambda a: get_text_at_position(a.get("x"), a.get("y")),
    "find_image": lambda a: find_image(a["template_base64"]),
    "find_text": lambda a: find_text(a["text"]),
}

def execute_action(action: Dict[str, Any]) -> ActionResult:
    """Executa uma única ação"""
    action_type = action.get("type")
    if action_type not in ACTION_HANDLERS:
        return ActionResult(False, action_type, error=f"Unknown action type: {action_type}")

    try:
        handler = ACTION_HANDLERS[action_type]
        return handler(action)
    except Exception as e:
        return ActionResult(False, action_type, error=f"Handler error: {str(e)}")

def process_request(request: Dict[str, Any]) -> Dict[str, Any]:
    """Processa uma requisição completa"""
    request_id = request.get("requestId", "unknown")
    actions = request.get("actions", [])
    session_id = request.get("sessionId", "default")

    results = []
    overall_success = True

    for action in actions:
        result = execute_action(action)
        results.append(asdict(result))
        if not result.success:
            overall_success = False

    return {
        "requestId": request_id,
        "sessionId": session_id,
        "success": overall_success,
        "results": results,
    }

def handle_client(conn: socket.socket):
    """Processa conexão de um cliente"""
    buffer = ""
    try:
        while True:
            data = conn.recv(4096)
            if not data:
                break
            buffer += data.decode("utf-8")

            # Processa linhas completas (JSON lines)
            while "\n" in buffer:
                line, buffer = buffer.split("\n", 1)
                line = line.strip()
                if not line:
                    continue

                try:
                    request = json.loads(line)
                    response = process_request(request)
                    conn.sendall((json.dumps(response) + "\n").encode("utf-8"))
                except json.JSONDecodeError:
                    conn.sendall((json.dumps({
                        "success": False,
                        "error": "Invalid JSON",
                        "results": []
                    }) + "\n").encode("utf-8"))
                except Exception as e:
                    conn.sendall((json.dumps({
                        "success": False,
                        "error": str(e),
                        "results": []
                    }) + "\n").encode("utf-8"))
    except Exception as e:
        print(f"Client handler error: {e}")
    finally:
        conn.close()

def main():
    """Ponto de entrada principal"""
    # Cria diretório do socket
    socket_dir = Path(SOCKET_PATH).parent
    socket_dir.mkdir(parents=True, exist_ok=True)

    # Remove socket antigo se existir
    if Path(SOCKET_PATH).exists():
        Path(SOCKET_PATH).unlink()

    # Cria socket Unix
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(SOCKET_PATH)
    server.listen(5)

    # Permissões do socket (apenas owner)
    os.chmod(SOCKET_PATH, 0o600)

    print(f"Computer Use Service listening on {SOCKET_PATH}")
    print(f"Display: {DISPLAY}")
    print(f"pyautogui: {PYAUTOGUI_AVAILABLE}")
    print(f"at-spi2: {ATTSPi_AVAILABLE}")
    print(f"PIL: {PIL_AVAILABLE}")

    try:
        while True:
            conn, _ = server.accept()
            client_thread = threading.Thread(target=handle_client, args=(conn,))
            client_thread.daemon = True
            client_thread.start()
    except KeyboardInterrupt:
        print("\nShutting down...")
    finally:
        server.close()
        if Path(SOCKET_PATH).exists():
            Path(SOCKET_PATH).unlink()

if __name__ == "__main__":
    main()