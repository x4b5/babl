# HANDOFF

STATUS: KLAAR

> Overdracht tussen autonome iteraties. Elke iteratie leest dit bestand eerst en werkt het
> bij na afloop. STATUS is altijd een van: BEZIG | KLAAR | GEBLOKKEERD.
> KLAAR = hele taak af, loop mag stoppen. GEBLOKKEERD = escalatie nodig, loop stopt.

## Huidige taak

Verbeterpunten uit de kritische ronde van 24 december 2026 toepassen.

## Wat is af

- Privacy (`19052e1`): Mistral via het EU-endpoint, transcripties wissen bij AssemblyAI na
  ophalen, toestemming per stap, teksten over bewaartermijnen kloppend gemaakt.
- Live (`2e80cc2`): altijd de volledige opname transcriberen, lokale live tekst via PCM,
  Real-time-knop verborgen, nooit twee Whisper-runs tegelijk.
- Lange opnames (`0aa85cc`): sprekers per deel genummerd, geen dubbele zinnen, geen JSON meer
  in de web-polijstroute, ruimere maximale lengte, aftiteling-filter knipt niet meer in zinnen.
- Vastlopers (`a4496f8`): zichtbare melding, annuleerknop, levenstekens vanaf de server.
- Inlog en venster (`1acf0fc`): 5 pogingen per minuut, vensters over het scherm.

## Waar ben je gebleven

Alles staat op de branch, checks groen. Er loopt niets half.

## Volgende stappen

1. Met echte sleutels controleren (kan niet zonder): werkt `MISTRAL_API_KEY` op
   `api.eu.mistral.ai`, en staat `mistral-large-latest` daar in de modellenlijst?
   `/api/health` toont `mistral_test: ok` als de sleutel werkt.
2. Op een Mac met Whisper: loopt de lokale live tekst goed mee?
3. Real-time via internet: `realtime-stream.ts` op PCM zetten (zie `pcm-capture.ts`), daarna
   kan de knop terug in `SettingsPanel.svelte`.

## Openstaande problemen of twijfels

- Vercel-testversies (Preview) bouwen alleen als `ACCESS_PASSWORD` ook voor Preview is ingesteld
  (import uit `$env/static/private` in `src/hooks.server.ts`). Voor polijsten en transcriptie
  zijn daar ook `MISTRAL_API_KEY` en `ASSEMBLYAI_API_KEY` nodig. "Redeploy" bij Production
  vernieuwt de testversie niet.
- `npm audit` meldt kwetsbaarheden in dependencies; bijwerken vraagt akkoord van de eigenaar.
- Kwaliteit van het Limburgs is niet gemeten; daarvoor zijn opnames met een goede uitwerking nodig.
- Dagbudget en inloglimiet leven in het geheugen per serverinstantie en zijn dus niet waterdicht.
- De aangepaste privacyteksten en verwerkingsovereenkomst zijn niet juridisch getoetst.
