import { useSyncReducer } from '@react-live-view/runtime';
import ClientCounter, { ClientBadge } from './ClientComponents.js';

const App = () => {
  const [userId] = useSyncReducer(
    (state: string, _action: { readonly type: 'noop' }) => state,
    'anonymous',
    'user',
    { id: 'node-adapter-test-user' }
  );

  return (
    <html lang="en">
      <head>
        <title>Client component integration test</title>
      </head>
      <body>
        <p>User: {userId}</p>
        <ClientCounter initialCount={7} label="Counter">
          <strong>Server-rendered slot</strong>
        </ClientCounter>
        <ClientBadge label="Named export" />
      </body>
    </html>
  );
};

export default App;
