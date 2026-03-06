"""Async HTTP client for BrickLink API."""

import asyncio
from typing import Any, Dict, List, Optional, Tuple

import aiohttp
from oauthlib.oauth1 import Client as OAuth1Client

from ..config import BrickLinkConfig
from ..exceptions import APIError


class AsyncBrickLinkClient:
    """Async HTTP client for BrickLink API with OAuth1 authentication."""

    def __init__(self, config: BrickLinkConfig, max_concurrent: int = 5):
        """Initialize the async client.

        Args:
            config: BrickLink API configuration.
            max_concurrent: Maximum concurrent requests.
        """
        self.config = config
        self.semaphore = asyncio.Semaphore(max_concurrent)
        self._oauth = OAuth1Client(
            config.consumer_key,
            client_secret=config.consumer_secret,
            resource_owner_key=config.access_token,
            resource_owner_secret=config.token_secret,
        )

    def _sign_request(self, url: str) -> Tuple[str, Dict[str, str]]:
        """Sign a request URL with OAuth1.

        Returns:
            Tuple of (signed_url, headers).
        """
        uri, headers, _ = self._oauth.sign(url, http_method="GET")
        return uri, dict(headers)

    async def get(
        self,
        session: aiohttp.ClientSession,
        endpoint: str,
        params: Optional[dict] = None,
    ) -> dict:
        """Make an async GET request to the BrickLink API.

        Args:
            session: aiohttp ClientSession.
            endpoint: API endpoint.
            params: Optional query parameters.

        Returns:
            Parsed JSON response.
        """
        async with self.semaphore:
            url = f"{self.config.base_url}{endpoint}"

            # Add params to URL for signing
            if params:
                param_str = "&".join(f"{k}={v}" for k, v in params.items() if v is not None)
                url_with_params = f"{url}?{param_str}" if param_str else url
            else:
                url_with_params = url

            signed_uri, headers = self._sign_request(url_with_params)
            headers["User-Agent"] = "FigFinder/2.0"

            try:
                timeout = aiohttp.ClientTimeout(total=self.config.timeout)
                async with session.get(signed_uri, headers=headers, timeout=timeout) as response:
                    response.raise_for_status()
                    return await response.json()
            except aiohttp.ClientError as e:
                raise APIError(f"Async API request failed: {e}") from e

    async def get_many(
        self,
        endpoints: List[str],
        params_list: Optional[List[Optional[dict]]] = None,
    ) -> List[Any]:
        """Fetch multiple endpoints concurrently.

        Args:
            endpoints: List of API endpoints.
            params_list: Optional list of params dicts (same length as endpoints).

        Returns:
            List of results (or exceptions).
        """
        if params_list is None:
            params_list = [None] * len(endpoints)

        async with aiohttp.ClientSession() as session:
            tasks = [
                self.get(session, ep, params)
                for ep, params in zip(endpoints, params_list)
            ]
            return await asyncio.gather(*tasks, return_exceptions=True)
