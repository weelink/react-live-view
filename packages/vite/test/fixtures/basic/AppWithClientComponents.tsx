import ClientCounter, { ClientBadge } from './ClientComponents.js';

const App = () => (
  <html lang="en">
    <head>
      <title>Client component integration test</title>
    </head>
    <body>
      <ClientCounter initialCount={7} label="Counter">
        <strong>Server-rendered slot</strong>
      </ClientCounter>
      <ClientBadge label="Named export" />
    </body>
  </html>
);

export default App;
