Ik heb de gepushte versie van `main` nagelopen. De productie-demo is inmiddels goed aangesloten: `build` en `start` staan in de demo-scripts en de Node-adapter wordt via de publieke `@react-live-view/vite/node`-export geïmporteerd.

Er is wel één concrete documentatiefout overgebleven: `packages/vite/README.md`**&#x20;verwijst nog naar&#x20;**`dist/server/src/App.js`, terwijl de werkende demo `dist/server/App.js` gebruikt. Dat moeten we corrigeren. Ik kijk ook meteen of de beschreven build-output en lifecycle overeenkomen met de adapter.

## **Bevindingen**

- `examples/demo/server.mjs` klopt met de werkende build-output: `dist/server/App.js`.
- De demo heeft de juiste `build`- en `start`-scripts.
- De package-export `@react-live-view/vite/node` bestaat en klopt.
- De adapterdocumentatie beschrijft correct dat de host-app de HTTP-server beheert en zelf `adapter.dispose()` moet aanroepen.
- De README toont nog de oude server-entrylocatie, zowel in de outputstructuur als in het codevoorbeeld.

Ik zou alleen `packages/vite/README.md` corrigeren. De relevante passage wordt:

```

dist/
├── client/
│   ├── .vite/
│   │   └── manifest.json
│   └── assets/
└── server/
    └── App.js

```

En in het `server.mjs`-voorbeeld:

```

const adapter = await createNodeServerAdapter({
  server,
  serverEntry: resolve(root, 'dist/server/App.js'),
  clientManifest: resolve(root, 'dist/client/.vite/manifest.json'),
  clientAssetsDir: resolve(root, 'dist/client'),
  onError(error) {
    console.error('[react-live-view]', error);
  },
});

```

De outputlocatie is hier gebaseerd op de daadwerkelijk geteste demo-entry `./src/App.tsx`. Ik zou niet suggereren dat iedere willekeurige entry noodzakelijk dezelfde bestandsnaam oplevert.

**Verder geen codewijzigingen nodig op basis van deze controle.**

Commit message:

`docs(vite): correct production server entry documentation`

Daarna is de documentatie op dit punt in lijn met de werkende productie-demo.
