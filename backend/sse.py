"""Hulpfuncties voor Server-Sent Events."""

import asyncio
from collections.abc import AsyncGenerator

# SSE-commentaarregel: houdt de verbinding levend en wordt door de browser genegeerd
KEEPALIVE_EVENT = ": ping\n\n"


async def with_keepalive(
    events: AsyncGenerator[str, None], interval: float = 10.0
) -> AsyncGenerator[str, None]:
    """Geef `events` door en stuur een levensteken zolang het volgende event uitblijft.

    Lokale modellen zijn soms minutenlang stil (model laden, opschoonronde). Zonder
    levensteken denkt de browser dat de verwerking is vastgelopen.
    """
    pending: asyncio.Task[str] | None = None
    try:
        while True:
            pending = asyncio.ensure_future(anext(events))
            while not (await asyncio.wait({pending}, timeout=interval))[0]:
                yield KEEPALIVE_EVENT
            try:
                event = pending.result()
            except StopAsyncIteration:
                return
            yield event
    finally:
        if pending is not None and not pending.done():
            pending.cancel()
            await asyncio.wait({pending})
        await events.aclose()
