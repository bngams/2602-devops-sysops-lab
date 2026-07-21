const express = require('express');
const path = require('path');
const operations = require('./operations.js');

const app = express();
const PORT = process.env.PORT || 3000;

// Sert la page HTML (a la racine du projet, deployee telle quelle par les TP suivants)
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'index.html'));
});

// Expose les fonctions testees au navigateur : le meme code que celui teste par mocha
app.get('/api/:op', (req, res) => {
  const { op } = req.params;
  const a = parseFloat(req.query.a);
  const b = parseFloat(req.query.b);

  if (typeof operations[op] !== 'function') {
    return res.status(404).json({ error: `Operation inconnue : ${op}` });
  }
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return res.status(400).json({ error: 'Parametres a et b requis' });
  }
  res.json({ op, a, b, result: operations[op](a, b) });
});

app.listen(PORT, () => {
  console.log(`Application demarree sur http://localhost:${PORT}`);
});

module.exports = app;
