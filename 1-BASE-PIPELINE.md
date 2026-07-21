# Mise en place d'un pipeline CI/CD GitLab — Projet JavaScript

## Rappels : CI/CD et pipelines GitLab

La configuration CI/CD de GitLab repose sur un fichier `.gitlab-ci.yml` placé à la racine du projet.

![Principe du fichier .gitlab-ci.yml](assets/images/image4.png)

> - `.gitlab-ci.yml` définit un ensemble de **jobs** (commandes à exécuter) regroupés en **stages** (étapes ordonnées)
> - Le **pipeline** est déclenché automatiquement à chaque `commit` / `push`
> - Il s'exécute dans un **runner** (un agent d'exécution configuré sur votre instance GitLab)

Exemple de pipeline avec plusieurs stages et jobs :

![Exemple de pipeline multi-stages](assets/images/image5.png)

### Ressources utiles

- [Référence syntaxe GitLab CI](https://docs.gitlab.com/ee/ci/yaml/)
- [Variables prédéfinies GitLab CI](https://docs.gitlab.com/ee/ci/variables/predefined_variables.html)

---

## Enoncé : Mise en place d'un projet JS avec un pipeline CI/CD

Vous allez créer un projet Node.js minimal et construire progressivement un pipeline CI/CD GitLab autour de lui.

---

## Etape 0 — Ajouter un runner Docker

Avant de créer le projet, il faut enregistrer un **runner Docker** sur votre instance GitLab. Ce runner sera utilisé par vos pipelines pour exécuter les jobs dans des conteneurs isolés.

### Qu'est-ce qu'un runner ?

Un **runner** est un agent qui écoute GitLab et exécute les jobs des pipelines. Il en existe plusieurs types :

| Type | Exécution | Usage typique |
|---|---|---|
| `shell` | Directement sur la machine hôte | Simple, rapide, pas isolé |
| `docker` | Dans un conteneur Docker | Isolé, reproductible, recommandé |

Pour ce TP, on utilise le runner **docker** : chaque job s'exécutera dans un conteneur frais basé sur l'image définie dans `.gitlab-ci.yml` (ex: `node:18`).

### Etape 0.1 — Démarrer le runner Docker

Le service `gitlab-runner-docker` est déjà déclaré dans `compose.yml`. S'assurer qu'il est lancé :

```bash
docker compose up -d gitlab-runner-docker
```

Vérifier qu'il tourne :

```bash
docker compose ps
```

### Etape 0.2 — Créer le runner dans GitLab

Dans l'interface GitLab, se rendre dans :
**Menu Admin > CI/CD > Runners** (ou **Settings > CI/CD > Runners** dans un groupe/projet)

Cliquer sur **New instance runner** (ou **Register an instance runner**) :

- **Platform** : Linux
- **Tags** : `docker` *(ce tag sera utilisé dans `.gitlab-ci.yml` pour cibler ce runner)*
- Cocher **Run untagged jobs** si vous voulez qu'il prenne aussi les jobs sans tag
- Cliquer sur **Create runner**

GitLab affiche alors une **commande d'enregistrement** avec un token. Copier cette commande.

### Etape 0.3 — Enregistrer le runner

Exécuter la commande d'enregistrement à l'intérieur du conteneur runner :

```bash
docker exec -it gitlab-runner-docker gitlab-runner register
```

Répondre aux questions interactives :

```text
GitLab instance URL: http://gitlab        # URL interne du service gitlab dans Docker
Registration token:  <coller le token>
Runner description:  docker-runner
Tags:                docker
Executor:            docker
Default Docker image: node:18
```

> **`http://gitlab`** : dans notre environnement Docker Compose, les services communiquent entre eux via leur nom de service. Le runner joint GitLab via `http://gitlab` (nom du service dans `compose.yml`), et non via `localhost:8080`.

Une fois enregistré, le fichier `gitlab-runner/docker-config.toml` est mis à jour automatiquement avec le token et la configuration du runner.

### Etape 0.4 — Vérifier l'enregistrement

Dans GitLab **Admin > CI/CD > Runners**, le runner `docker-runner` doit apparaître avec un indicateur vert (online).

> **Note Docker socket :** Le compose monte `/var/run/docker.sock` dans le runner. Cela permet au runner de lancer des conteneurs Docker depuis l'intérieur du conteneur runner — nécessaire pour les jobs qui construisent des images Docker (étapes ultérieures). Pour ce premier TP (install npm + tests), ce n'est pas encore utilisé.

### Etape 0.5 — Configurer la résolution réseau dans `docker-config.toml`

Après l'enregistrement, éditer manuellement `gitlab-runner/docker-config.toml` et ajouter `network_mode` dans la section `[runners.docker]` :

```toml
[runners.docker]
  # ...
  network_mode = "devops-lab_default"
```

**Pourquoi ?** Chaque job s'exécute dans un **conteneur éphémère** créé par le runner. Par défaut ce conteneur n'est rattaché à aucun réseau Docker Compose, donc il ne peut pas résoudre `gitlab.local`. En le forçant sur `devops-lab_default`, il rejoint le réseau interne du lab où le DNS Docker connaît déjà `gitlab.local` comme alias du service `gitlab`.

Redémarrer le runner pour appliquer :

```bash
docker compose restart gitlab-runner-docker
```

---

## Etape 1 — Créer un nouveau projet GitLab

Dans l'interface GitLab :

1. Cliquer sur **New project > Create blank project**
2. Nommer le projet : `pipeline-2505-CICD-<vos-initiales>` *(ex: `pipeline-2505-CICD-NB`)*
3. Choisir la visibilité **Public** (plus simple pour les tests)
4. Cocher **Initialize repository with a README**
5. Cliquer sur **Create project**

![Création d'un projet blank GitLab](assets/images/image2.png)

---

## Etape 1 — Cloner le projet en local

/!\ cloner dans un nouveau dossier et pas dans le dossier devops-lab

### Qu'est-ce que `git clone` ?

`git clone` télécharge une copie complète du dépôt GitLab sur votre machine. Vous travaillez ensuite localement, puis vous renvoyez vos modifications vers GitLab.

### Récupérer l'URL SSH du projet

Sur la page du projet GitLab, cliquer sur **Code** puis copier l'URL **Clone with SSH**.

![Accès au Web IDE GitLab](assets/images/image3.png)

> Dans notre lab local, l'URL SSH suit ce format :
> ```
> ssh://git@localhost:2222/<groupe-ou-user>/<nom-projet>.git
> ```
> *(GitLab tourne sur le port 2222 en SSH dans notre environnement Docker)*

### Cloner le dépôt

Ouvrir un terminal et lancer :

```bash
git clone ssh://git@localhost:2222/<votre-groupe>/<votre-projet>.git
```

Un dossier portant le nom du projet est créé. Se placer dedans :

```bash
cd <votre-projet>
```

Vous êtes maintenant dans votre dépôt local, prêt à travailler.

### Ajouter les fichiers de dépendances

**`npm`** est le gestionnaire de paquets de Node.js (l'équivalent d'`apt` pour Debian). Il s'appuie sur deux fichiers pour gérer les dépendances d'un projet :

| Fichier | Rôle |
|---|---|
| `package.json` | Déclare les dépendances et les scripts du projet |
| `package-lock.json` | Verrouille les versions exactes installées (reproductibilité) |

Créer ces deux fichiers à la racine du projet en copiant le contenu ci-dessous.

> **Note :** Les versions de librairies utilisées ici sont volontairement anciennes — cela permettra d'identifier des vulnérabilités lors d'une analyse de sécurité dans une étape ultérieure.

**`package.json`** ([télécharger](assets/attachments/package.json)) :

```json
{
  "name": "js-testing",
  "version": "1.0.0",
  "description": "",
  "main": "index.js",
  "scripts": {
    "test": "mocha"
  },
  "keywords": [],
  "author": "",
  "license": "ISC",
  "devDependencies": {
    "mocha": "^5.2.0"
  }
}
```

**`package-lock.json`** ([télécharger](assets/attachments/package-lock.json)) : verrouille les versions exactes de chaque dépendance (y compris les dépendances transitives). Ce fichier est normalement généré automatiquement par `npm install`, mais on le fournit ici pour garantir la reproductibilité des builds.

### Ajouter un `.gitignore`

Le dossier `node_modules/` est l'endroit où npm télécharge tous les paquets. Ce dossier peut peser plusieurs centaines de Mo et **ne fait pas partie du code source** : il ne doit pas être versionné dans git.

Créer un fichier `.gitignore` à la racine avec ce contenu :

```text
node_modules
```

---

## Etape 2 — Ajouter le code source

### Fichier `operations.js`

Ce fichier expose quatre fonctions mathématiques simples que nous allons tester.

```js
const add      = (x, y) => (+x) + (+y);
const subtract = (x, y) => (+x) - (+y);
const multiply = (x, y) => (+x) * (+y);
const divide   = (x, y) => (+x) / (+y);

module.exports = {
  add,
  subtract,
  multiply,
  divide,
}
```

> Le `(+x)` convertit le paramètre en nombre (même s'il est passé en string). `module.exports` expose les fonctions pour qu'elles soient importables depuis d'autres fichiers.

### Fichier `test.js`

**Mocha** est un framework de tests JavaScript (l'équivalent de JUnit pour Java). Il lit les fichiers de tests et exécute chaque `it(...)` en vérifiant que les assertions passent.

```js
// Importer le fichier operations.js
const operations = require('./operations.js');
// Importer le module assert (vérifie des égalités)
const assert = require('assert');

describe('testing', () => {
    // Tester chaque fonction de operations.js
    it('should be 40 when you add 20 and 20', () => {
        const wantedResult = 40;
        const result = operations.add(20, 20);
        // L'ordre compte : assert.equal(valeur_obtenue, valeur_attendue)
        assert.equal(result, wantedResult);
    })
})
```

> `describe` regroupe des tests liés. `it` définit un test unitaire. Si l'assertion échoue, le test est marqué en erreur et le job du pipeline échouera.

---

## Etape 3 — Versionner et envoyer les fichiers sur GitLab

Vous avez créé 4 fichiers en local. Il faut maintenant les enregistrer dans git et les envoyer sur GitLab.

### Etape 3.1 — `git add` : préparer les fichiers à enregistrer

Git ne suit pas automatiquement tous vos fichiers. Il faut lui dire explicitement quels fichiers inclure dans le prochain enregistrement. C'est la **zone de staging** (ou index).

```bash
# Vérifier l'état du dépôt : quels fichiers sont nouveaux / modifiés ?
git status
```

Vous verrez les fichiers en rouge (non suivis). Pour les ajouter :

```bash
# Ajouter tous les fichiers du dossier courant
git add .

# Ou fichier par fichier si vous voulez être précis
git add package.json package-lock.json .gitignore operations.js test.js
```

> `git add` ne sauvegarde rien encore — il dit juste à git "ces fichiers feront partie de mon prochain commit". Relancer `git status` pour voir les fichiers en vert (staged).

### Etape 3.2 — `git commit` : créer un point de sauvegarde

Un **commit** est un enregistrement permanent de l'état de vos fichiers à un instant T. C'est comme une "photo" du projet, avec un message qui explique ce qui a changé.

```bash
git commit -m ":tada: init project with source and tests"
```

> **Gitmoji** : préfixer les messages de commit avec un emoji permet de comprendre le type de changement en un coup d'œil. Quelques exemples courants :
>
> | Emoji | Code | Signification |
> |---|---|---|
> | 🎉 | `:tada:` | Premier commit, initialisation |
> | ✨ | `:sparkles:` | Nouvelle fonctionnalité |
> | 🐛 | `:bug:` | Correction de bug |
> | 🔧 | `:wrench:` | Configuration |
> | 📝 | `:memo:` | Documentation |
>
> Référence complète : [gitmoji.dev](https://gitmoji.dev)

### Etape 3.3 — `git push` : envoyer les commits sur GitLab

Le commit n'existe pour l'instant que sur votre machine. `git push` envoie vos commits vers GitLab (le dépôt distant, appelé `origin`).

```bash
git push
```

> **Pourquoi pousser ?**
> - GitLab conserve une copie centralisée accessible à toute l'équipe
> - C'est le push qui **déclenche le pipeline CI/CD** : GitLab détecte le nouveau commit et lance automatiquement les jobs définis dans `.gitlab-ci.yml`
> - Sans push, votre travail reste uniquement en local

Vérifier dans GitLab (onglet **CI/CD > Pipelines**) qu'un pipeline a bien été déclenché. Pour l'instant il n'y a pas encore de `.gitlab-ci.yml`, donc aucun pipeline — c'est normal.

---

## Etape 4 — Créer le pipeline `.gitlab-ci.yml`

### Accéder à l'éditeur de pipeline

Dans le menu latéral du projet GitLab : **CI/CD > Editor**, puis cliquer sur **Configure pipeline**.

![Accès à l'éditeur de pipeline CI/CD](assets/images/image1.png)

---

### Phase 1 : Pipeline simple — 1 stage, 1 job

Objectif : créer un pipeline qui installe les dépendances **et** lance les tests dans un seul job.

**Concepts clés :**

| Terme | Définition |
|---|---|
| `stages` | Liste ordonnée des étapes du pipeline |
| `job` | Unité de travail : un nom, un stage, des commandes |
| `image` | Image Docker utilisée comme environnement d'exécution |
| `script` | Liste de commandes shell exécutées par le job |
| `tags` | Permet de cibler un runner spécifique (ici le runner Docker du lab) |

![Syntaxe d'un job avec image et tags](assets/images/image6.png)

**Votre fichier `.gitlab-ci.yml` doit :**

- Déclarer **1 stage** : `build`
- Contenir **1 job** qui :
  - Utilise une image Node.js (`node:18` recommandé)
  - Cible le runner Docker avec le tag `docker`
  - Exécute `npm install` puis `npm run test`

Squelette à compléter :

```yaml
stages:
  - ...       # nom du stage

mon-job:
  image: node:...    # choisir une version node (ex: node:18)
  stage: ...         # rattacher au bon stage
  tags:
    - docker
  script:
    - commande 1
    - commande 2
```

---

### Phase 2 : Pipeline multi-stages — build + test séparés

Objectif : séparer l'installation des dépendances et l'exécution des tests en **2 stages distincts**.

**Pourquoi ?**
- Meilleure visibilité : on voit clairement quelle étape échoue
- Réutilisabilité : le stage `test` peut être rejoué sans refaire le `build`

**Problème :** chaque job s'exécute dans un conteneur isolé et vide. Le dossier `node_modules/` installé dans le job `build` n'existe plus dans le job `test`.
**Solution :** utiliser le système de **cache** GitLab pour partager `node_modules/` entre les jobs.

```yaml
image: 'node:18'

cache:
  paths:
    - node_modules/   # mise en cache du dossier d'installation npm

stages:
  - build
  - test

build-app:
  stage: build
  tags:
    - docker
  script:
    - npm install

unit-test-job:
  stage: test         # s'exécute APRES que le stage build soit terminé avec succès
  tags:
    - docker
  script:
    - npm run test
```

> Le cache est stocké côté runner et restauré au début de chaque job qui le déclare. Ainsi, `node_modules/` sera disponible dans le job `unit-test-job` sans refaire `npm install`.

---

## Etape 5 — Audit de sécurité des dépendances (SAST)

**SAST** = Static Application Security Testing. Il s'agit d'analyser le code ou les dépendances **sans l'exécuter**, afin de détecter des vulnérabilités connues.

### npm audit

`npm` intègre une commande d'audit qui compare les dépendances du projet avec une base de vulnérabilités connues (CVE) :

```bash
npm audit
```

Ajouter un **nouveau stage** `audit` et un **nouveau job** dans votre pipeline pour exécuter cette commande.

**Bonus :** Générer un rapport HTML avec `npm-audit-html` et le sauvegarder comme **artefact GitLab** (fichier téléchargeable depuis l'interface après le pipeline).

`npm-audit-html` doit d'abord être installé (avec npm install ou npx pour une installation à la volée), puis on lui passe le résultat de `npm audit` via un pipe :

```bash
npm audit --json | npx npm-audit-html --output audit-report.html
```

Ressource : [npm-audit-html](https://www.npmjs.com/package/npm-audit-html)

> Les artefacts GitLab se déclarent avec la clé `artifacts` dans un job. Cela permet de conserver et télécharger les fichiers produits (rapports, binaires compilés, etc.) depuis l'interface GitLab après l'exécution du pipeline.

> **Tip — `allow_failure: true`**
>
> `npm audit` retourne un **code de sortie non-zero** dès qu'il détecte des vulnérabilités, ce qui fait échouer le job et bloque le pipeline. Comme nos dépendances sont volontairement anciennes, cela arrivera systématiquement.
>
> Pour que le pipeline continue malgré les vulnérabilités détectées (et qu'on puisse quand même récupérer le rapport en artefact), ajouter `allow_failure: true` au job :
>
> ```yaml
> audit-job:
>   stage: audit
>   tags:
>     - docker
>   script:
>     - npm install -g npm-audit-html
>     - npm audit --json | npm-audit-html --output audit-report.html
>   allow_failure: true   # le pipeline reste vert même si des vulnérabilités sont trouvées
>   artifacts:
>     paths:
>       - audit-report.html
> ```
>
> Le job apparaîtra avec un statut **orange** (warning) dans GitLab au lieu de rouge (erreur bloquante) — signalant qu'il y a des vulnérabilités à traiter, sans empêcher le déploiement.

---

## Recap — Structure finale du pipeline

```text
stages: build → test → audit

build-app       (stage: build)  → npm install
unit-test-job   (stage: test)   → npm run test
audit-job       (stage: audit)  → npm audit
```
