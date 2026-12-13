"""Accès au partage Google Drive contenant les relevés PDF (un PDF par mois).

Méthodologie à trancher : le partage peut être celui du **client** ou celui de
l'**expert-comptable** (mode 'client' | 'expert-comptable', env FLOW_DRIVE_MODE).
Tant que l'API Google Drive n'est pas fournie/configurée (GOOGLE_DRIVE_FOLDER_ID),
les méthodes lèvent DriveNotConfigured et les endpoints répondent 501.
"""

import os


class DriveNotConfigured(Exception):
    pass


class DriveClient:
    def __init__(self, folder_id: str | None = None, mode: str | None = None):
        self.folder_id = folder_id or os.environ.get("GOOGLE_DRIVE_FOLDER_ID")
        self.mode = mode or os.environ.get("FLOW_DRIVE_MODE", "client")

    @property
    def configured(self) -> bool:
        return bool(self.folder_id)

    def list_pdfs(self) -> list[dict]:
        if not self.configured:
            raise DriveNotConfigured(
                "Partage Drive non configuré (GOOGLE_DRIVE_FOLDER_ID) ; "
                "méthodologie client/expert-comptable à définir"
            )
        raise NotImplementedError("API Google Drive à fournir ultérieurement")

    def download(self, name: str) -> bytes:
        if not self.configured:
            raise DriveNotConfigured(
                "Partage Drive non configuré (GOOGLE_DRIVE_FOLDER_ID) ; "
                "méthodologie client/expert-comptable à définir"
            )
        raise NotImplementedError("API Google Drive à fournir ultérieurement")
