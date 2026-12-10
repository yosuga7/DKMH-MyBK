"""Console and optional Telegram notifications."""

from __future__ import annotations

from datetime import datetime

import requests


class Notifier:
    """Logs messages to stdout and optionally pushes alerts via Telegram Bot API."""

    def __init__(self, bot_token: str = "", chat_id: str = "") -> None:
        self.bot_token = bot_token.strip()
        self.chat_id = chat_id.strip()

    @property
    def telegram_enabled(self) -> bool:
        return bool(self.bot_token and self.chat_id)

    def send(self, message: str, level: str = "INFO") -> bool:
        ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        print(f"[{ts}] [{level}] {message}", flush=True)
        if not self.telegram_enabled:
            return False
        url = f"https://api.telegram.org/bot{self.bot_token}/sendMessage"
        try:
            resp = requests.post(
                url,
                json={"chat_id": self.chat_id, "text": f"[{level}] {message}"},
                timeout=10,
            )
            return resp.ok
        except Exception as exc:
            print(f"[{ts}] [WARN] Gửi Telegram thất bại: {exc}", flush=True)
            return False
