const { defineConfig } = require('cypress');

module.exports = defineConfig({
  // Cypress 15 : desactive l'ancien Cypress.env() (warning de securite au demarrage)
  allowCypressEnv: false,
  e2e: {
    baseUrl: 'http://localhost:3000',
    specPattern: 'cypress/e2e/**/*.cy.js',
    supportFile: false,
    video: true,
    screenshotOnRunFailure: true,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
});
