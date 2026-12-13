"""Client EDI Teledec (partenaire EDI agréé impots.gouv.fr).

L'API Teledec sera fournie ultérieurement : tant qu'elle n'est pas configurée
(variables d'environnement TELEDEC_API_URL / TELEDEC_API_KEY), `transmettre`
lève TeledecNotConfigured et aucun accusé de réception n'est émis.
"""

import os


class TeledecNotConfigured(Exception):
    pass


class TeledecClient:
    def __init__(self, base_url: str | None = None, api_key: str | None = None):
        self.base_url = base_url or os.environ.get("TELEDEC_API_URL")
        self.api_key = api_key or os.environ.get("TELEDEC_API_KEY")

    @property
    def configured(self) -> bool:
        return bool(self.base_url and self.api_key)

    def transmettre(self, cerfa_type: str, xml_message: str) -> dict:
        """Transmet le message EDI du cerfa et renvoie l'accusé de réception."""
        if not self.configured:
            raise TeledecNotConfigured(
                "API Teledec non fournie (configurer TELEDEC_API_URL / TELEDEC_API_KEY)"
            )
        raise NotImplementedError(
            "API Teledec fournie ultérieurement : brancher l'appel HTTP ici"
        )
