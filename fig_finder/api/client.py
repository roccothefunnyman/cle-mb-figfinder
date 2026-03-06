"""HTTP client for BrickLink API."""

import socket
from typing import Optional

import requests
from requests.adapters import HTTPAdapter
from requests_oauthlib import OAuth1
from urllib3.util import Retry

from ..config import BrickLinkConfig
from ..exceptions import APIError, OfflineError


class BrickLinkClient:
    """HTTP client for BrickLink API with OAuth1 authentication."""

    def __init__(self, config: BrickLinkConfig):
        """Initialize the client.

        Args:
            config: BrickLink API configuration.
        """
        self.config = config
        self._online: Optional[bool] = None
        self._session = self._create_session()

    def _create_session(self) -> requests.Session:
        """Create a requests session with OAuth1 auth and retry logic."""
        auth = OAuth1(
            self.config.consumer_key,
            self.config.consumer_secret,
            self.config.access_token,
            self.config.token_secret,
        )

        session = requests.Session()
        session.auth = auth
        session.headers.update({"User-Agent": "FigFinder/2.0"})

        retry = Retry(
            total=3,
            backoff_factor=0.5,
            status_forcelist=[502, 503, 504],
        )
        adapter = HTTPAdapter(max_retries=retry)
        session.mount("https://", adapter)
        session.mount("http://", adapter)

        return session

    @property
    def is_online(self) -> bool:
        """Check if BrickLink API is reachable."""
        if self._online is None:
            self._online = self._check_connectivity()
        return self._online

    def _check_connectivity(self) -> bool:
        """Check if api.bricklink.com can be DNS-resolved."""
        try:
            socket.gethostbyname("api.bricklink.com")
            return True
        except socket.error:
            return False

    def get(self, endpoint: str, params: Optional[dict] = None) -> dict:
        """Make a GET request to the BrickLink API.

        Args:
            endpoint: API endpoint (e.g., "/colors").
            params: Optional query parameters.

        Returns:
            Parsed JSON response.

        Raises:
            OfflineError: If BrickLink is not reachable.
            APIError: If the request fails.
        """
        if not self.is_online:
            raise OfflineError("BrickLink API is not reachable")

        url = f"{self.config.base_url}{endpoint}"

        try:
            response = self._session.get(url, params=params, timeout=self.config.timeout)
            response.raise_for_status()
            return response.json()
        except requests.exceptions.RequestException as e:
            self._online = False
            raise APIError(f"API request failed: {e}") from e

    def put(self, endpoint: str, json_data: Optional[dict] = None) -> dict:
        """Make a PUT request to the BrickLink API.

        Args:
            endpoint: API endpoint.
            json_data: JSON body to send.

        Returns:
            Parsed JSON response.
        """
        if not self.is_online:
            raise OfflineError("BrickLink API is not reachable")

        url = f"{self.config.base_url}{endpoint}"

        try:
            response = self._session.put(url, json=json_data, timeout=self.config.timeout)
            response.raise_for_status()
            return response.json()
        except requests.exceptions.RequestException as e:
            self._online = False
            raise APIError(f"API PUT request failed: {e}") from e

    def delete(self, endpoint: str) -> dict:
        """Make a DELETE request to the BrickLink API.

        Args:
            endpoint: API endpoint.

        Returns:
            Parsed JSON response.
        """
        if not self.is_online:
            raise OfflineError("BrickLink API is not reachable")

        url = f"{self.config.base_url}{endpoint}"

        try:
            response = self._session.delete(url, timeout=self.config.timeout)
            response.raise_for_status()
            return response.json()
        except requests.exceptions.RequestException as e:
            self._online = False
            raise APIError(f"API DELETE request failed: {e}") from e
