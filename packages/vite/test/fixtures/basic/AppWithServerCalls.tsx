import { useState } from 'react';
import ClientComposer from './ClientComposer.js';

const App = () => {
  const [savedMessage, setSavedMessage] = useState('');
  let messageNumber = 0;

  return (
    <html lang="en">
      <head>
        <title>Client Component server call test</title>
      </head>
      <body>
        <ClientComposer
          server={{
            submit: async (draft: string) => {
              const id = `message-${++messageNumber}`;
              await Promise.resolve();
              setSavedMessage(draft);
              return { id };
            },
          }}
        />
        <output data-testid="saved-message">{savedMessage}</output>
      </body>
    </html>
  );
};

export default App;
