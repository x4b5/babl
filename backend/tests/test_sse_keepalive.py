"""Tests voor levenstekens in SSE-streams."""
import asyncio
import json

import routes.polish as polish_module
from models import PolishingRequest
from sse import KEEPALIVE_EVENT, with_keepalive


def test_keepalive_between_slow_events():
    async def slow():
        yield "a"
        await asyncio.sleep(0.05)
        yield "b"

    async def run():
        return [event async for event in with_keepalive(slow(), interval=0.02)]

    events = asyncio.run(run())
    assert [e for e in events if e != KEEPALIVE_EVENT] == ["a", "b"]
    assert KEEPALIVE_EVENT in events


def test_generator_is_closed_when_client_leaves():
    closed = []

    async def endless():
        try:
            while True:
                await asyncio.sleep(10)
                yield "x"
        finally:
            closed.append(True)

    async def run():
        stream = with_keepalive(endless(), interval=0.01)
        assert await anext(stream) == KEEPALIVE_EVENT
        await stream.aclose()

    asyncio.run(run())
    assert closed == [True]


def test_polish_route_processes_each_sentence_once(monkeypatch):
    """Lange tekst via de API-tak: geen overlap, witregel tussen de stukken."""
    seen = []

    async def fake_stream(chunk, lang, model, context, temperature, system_prompt):
        seen.append(chunk)
        yield f"[{len(seen)}]"

    monkeypatch.setattr(polish_module, "MISTRAL_API_KEY", "test")
    monkeypatch.setattr(polish_module, "polish_chunk_mistral_stream", fake_stream)
    text = " ".join(f"Dit is zin nummer {i} van de test." for i in range(120))

    async def run():
        resp = await polish_module.polish(PolishingRequest(text=text, language="nl", mode="api"))
        return [e async for e in resp.body_iterator]

    events = asyncio.run(run())
    assert " ".join(seen) == text
    tokens = [json.loads(e[6:]) for e in events if e.startswith("data: ")]
    assert "".join(t["text"] for t in tokens if t["type"] == "token") == "[1]\n\n[2]\n\n[3]"
