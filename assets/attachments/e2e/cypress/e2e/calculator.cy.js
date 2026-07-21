describe('Calculatrice DevOps Lab', () => {
  beforeEach(() => {
    // baseUrl est defini dans cypress.config.js -> '/' = http://localhost:3000/
    cy.visit('/');
  });

  it('affiche la page avec le titre et la calculatrice', () => {
    cy.contains('h1', 'DevOps Lab').should('be.visible');
    cy.get('[data-cy=btn-add]').should('be.visible');
  });

  // ---------------------------------------------------------------
  // EXEMPLE FOURNI : lisez-le bien, les 3 suivants sont sur le meme modele
  // ---------------------------------------------------------------
  it('additionne 20 et 20 pour donner 40', () => {
    cy.get('[data-cy=input-a]').clear().type('20');   // remplit le champ A
    cy.get('[data-cy=input-b]').clear().type('20');   // remplit le champ B
    cy.get('[data-cy=btn-add]').click();              // clique sur "Addition"
    cy.get('[data-cy=result]').should('contain', '40'); // verifie le resultat affiche
  });

  // ---------------------------------------------------------------
  // A VOUS DE JOUER : ecrivez les 3 tests suivants
  // ---------------------------------------------------------------

  it('soustrait 20 et 5 pour donner 15', () => {
    // TODO : remplir input-a avec 20 et input-b avec 5
    // TODO : cliquer sur [data-cy=btn-subtract]
    // TODO : verifier que [data-cy=result] contient 15
  });

  it('multiplie 20 et 5 pour donner 100', () => {
    // TODO : meme structure, bouton [data-cy=btn-multiply], resultat 100
  });

  it('divise 20 par 5 pour donner 4', () => {
    // TODO : meme structure, bouton [data-cy=btn-divide], resultat 4
  });

  // BONUS : que se passe-t-il si b = 0 ?
  // TODO (bonus) : ecrire un test qui verifie le message d'erreur
  //                affiche par la page quand on divise par zero
});
