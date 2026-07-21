describe('Calculatrice DevOps Lab', () => {
  beforeEach(() => {
    cy.visit('/');
  });

  it('affiche la page avec le titre et la calculatrice', () => {
    cy.contains('h1', 'DevOps Lab').should('be.visible');
    cy.get('[data-cy=btn-add]').should('be.visible');
  });

  it('additionne 20 et 20 pour donner 40', () => {
    cy.get('[data-cy=input-a]').clear().type('20');
    cy.get('[data-cy=input-b]').clear().type('20');
    cy.get('[data-cy=btn-add]').click();
    cy.get('[data-cy=result]').should('contain', '40');
  });

  it('soustrait 20 et 5 pour donner 15', () => {
    cy.get('[data-cy=input-a]').clear().type('20');
    cy.get('[data-cy=input-b]').clear().type('5');
    cy.get('[data-cy=btn-subtract]').click();
    cy.get('[data-cy=result]').should('contain', '15');
  });

  it('multiplie 20 et 5 pour donner 100', () => {
    cy.get('[data-cy=input-a]').clear().type('20');
    cy.get('[data-cy=input-b]').clear().type('5');
    cy.get('[data-cy=btn-multiply]').click();
    cy.get('[data-cy=result]').should('contain', '100');
  });

  it('divise 20 par 5 pour donner 4', () => {
    cy.get('[data-cy=input-a]').clear().type('20');
    cy.get('[data-cy=input-b]').clear().type('5');
    cy.get('[data-cy=btn-divide]').click();
    cy.get('[data-cy=result]').should('contain', '4');
  });

  it('refuse la division par zero', () => {
    cy.get('[data-cy=input-a]').clear().type('20');
    cy.get('[data-cy=input-b]').clear().type('0');
    cy.get('[data-cy=btn-divide]').click();
    cy.get('[data-cy=result]').should('contain', 'Division par z');
  });
});
