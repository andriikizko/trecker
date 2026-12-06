// Локальний запуск API без Vercel: npm run dev:api
import app from './app.js';

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Tracker API: http://localhost:${port}`));
