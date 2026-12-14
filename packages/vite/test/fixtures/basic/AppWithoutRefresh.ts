import { createElement } from 'react';

/**
 * Application entry without JSX or React Refresh instrumentation.
 */
const App = () =>
  createElement(
    'html',
    { lang: 'en' },
    createElement('head', null, createElement('title', null, 'Fallback baseline')),
    createElement('body', null, createElement('p', null, 'Fallback baseline'))
  );

export default App;
