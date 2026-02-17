# Tests SAST — Outils d'analyse de sécurité statique

Suite de [1-BASE-PIPELINE.md](1-BASE-PIPELINE.md) — on a déjà intégré `npm audit` dans notre pipeline. On va maintenant explorer d'autres outils SAST plus complets et plus utilisés en entreprise.

---

## Rappel : qu'est-ce que le SAST ?

**SAST** (Static Application Security Testing) = analyser le code ou les dépendances **sans exécuter l'application**, pour détecter :

- Des **vulnérabilités connues** dans les dépendances (CVE — Common Vulnerabilities and Exposures)
- Des **mauvaises pratiques** de code (injection, secrets en clair, etc.)
- Des **mauvaises configurations** (Dockerfile, fichiers IaC...)

| Outil | Périmètre | Type |
|---|---|---|
| `npm audit` | Dépendances npm | CVE |
| **Trivy** | Dépendances, filesystem, images Docker | CVE + misconfig |
| **OSV Scanner** | Dépendances multi-langages | CVE (base OSV) |
| **Snyk** | Code + dépendances + containers | CVE + code analysis |
| **SonarQube** | Code source (qualité + sécurité) | Code analysis |

---

# PHASE 1 — Outils spécialisés CVE et dépendances

## Trivy

### Présentation

**Trivy** (par Aqua Security) est un scanner open-source polyvalent. Il peut analyser :
- Les **dépendances** d'un projet (`trivy fs`) à partir des fichiers `package-lock.json`, `requirements.txt`, `go.sum`, etc.
- Les **images Docker** (`trivy image`)
- Les **fichiers de configuration** (Dockerfile, Kubernetes, Terraform...)

C'est l'un des outils les plus utilisés dans les pipelines CI/CD modernes.

Référence : [https://trivy.dev/docs/latest/tutorials/integrations/gitlab-ci/](https://trivy.dev/docs/latest/tutorials/integrations/gitlab-ci/)

### Intégration dans le pipeline GitLab CI

Ajouter un stage `trivy` et le job suivant dans `.gitlab-ci.yml` :

```yaml
trivy-scan:
  stage: audit
  image:
    name: docker.io/aquasec/trivy:latest
    entrypoint: [""]
  script:
    # Scanner les dépendances du projet (filesystem scan)
    - trivy fs --scanners vuln --format table .
  allow_failure: true
```

> **`trivy fs`** scanne le système de fichiers du projet. Trivy détecte automatiquement les fichiers de dépendances présents (`package-lock.json`, etc.) et les analyse contre sa base de CVE.

**Variante avec rapport HTML (artefact lisible) :**

Trivy supporte des templates de rendu personnalisés. Pour générer un rapport HTML, il faut d'abord récupérer le template depuis le dépôt Trivy :

Template source : [https://github.com/aquasecurity/trivy/blob/main/contrib/html.tpl](https://github.com/aquasecurity/trivy/blob/main/contrib/html.tpl)

```yaml
trivy-scan:
  stage: audit
  image:
    name: docker.io/aquasec/trivy:latest
    entrypoint: [""]
  tags:
    - docker
  script:
    # Télécharger la base de données en amont (évite les timeouts pendant le scan)
    - trivy fs --download-db-only
    # Télécharger le template HTML depuis le dépôt Trivy
    - curl -fsSL https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/html.tpl -o html.tpl
    # Scanner et générer le rapport HTML avec le template
    - trivy fs --scanners vuln
        --format template --template "@html.tpl"
        --output trivy-report.html .
  allow_failure: true
  artifacts:
    paths:
      - trivy-report.html
    when: always   # récupérer l'artefact même si le job est en allow_failure
```

> Le template est téléchargé dans le job via `curl` et référencé avec `@html.tpl` (le préfixe `@` indique à Trivy que c'est un fichier, pas une chaîne de template inline). On peut aussi le pré-placer dans un dossier sur le runner (ex: `/usr/local/share/trivy/html.tpl`) pour éviter le téléchargement à chaque pipeline.

**Variante avec rapport au format natif GitLab :**

```yaml
  script:
    - trivy fs --download-db-only
    - curl -fsSL https://raw.githubusercontent.com/aquasecurity/trivy/main/contrib/gitlab.tpl -o gitlab.tpl
    - trivy fs --scanners vuln
        --format template --template "@gitlab.tpl"
        --output trivy-report.json .
  artifacts:
    paths:
      - trivy-report.json
    reports:
      dependency_scanning: trivy-report.json
```

> Le template `gitlab.tpl` génère un rapport au format natif GitLab qui s'intègre dans l'onglet **Security > Dependency scanning** du projet (disponible selon l'édition GitLab).

**Options utiles :**

| Option | Description |
|---|---|
| `--severity HIGH,CRITICAL` | Filtrer par niveau de sévérité |
| `--exit-code 1` | Faire échouer le job si des vulnérabilités sont trouvées |
| `--exit-code 0` | Toujours passer (pour information uniquement) |
| `--ignore-unfixed` | Ignorer les CVE sans correctif disponible |

---

## OSV Scanner

### Présentation

**OSV Scanner** (par Google) est un scanner de vulnérabilités basé sur la base de données **OSV** ([osv.dev](https://osv.dev)) — une base ouverte et cross-langages alimentée par GitHub, PyPI, npm, Go, Maven, et d'autres.

Avantage par rapport à `npm audit` : il supporte de nombreux écosystèmes (Node.js, Python, Go, Rust, Java...) avec le même outil.

Référence : [https://github.com/google/osv-scanner](https://github.com/google/osv-scanner)

### Approche 1 — Runner Docker (image officielle)

La façon la plus simple : utiliser l'image Docker officielle `ghcr.io/google/osv-scanner` dans un job avec le runner docker.

```yaml
osv-scan:
  stage: audit
  image:
    name: ghcr.io/google/osv-scanner:latest
    entrypoint: [""]
  tags:
    - docker
  script:
    # Scanner à partir du package-lock.json
    - osv-scanner scan -L package-lock.json
  allow_failure: true
```

**Variante avec scan récursif et rapport JSON :**

```yaml
osv-scan:
  stage: audit
  image:
    name: ghcr.io/google/osv-scanner:latest
    entrypoint: [""]
  tags:
    - docker
  script:
    # Scan récursif de tous les fichiers de lock du projet, sortie JSON
    - osv-scanner scan source -r . --format json > osv-report.json || true
  allow_failure: true
  artifacts:
    paths:
      - osv-report.json
```

> **`-r`** (recursive) : OSV Scanner détecte automatiquement tous les fichiers de lock (`package-lock.json`, `Pipfile.lock`, `go.sum`...) dans les sous-dossiers.

> Le `|| true` permet de générer le rapport JSON même quand des vulnérabilités sont détectées (osv-scanner retourne un code non-zero dans ce cas), avant que `allow_failure` prenne le relai pour le statut du job.

---

### Approche 2 — Runner Shell (téléchargement du binaire)

Si on utilise un runner de type **shell** (sans Docker), on peut télécharger directement le binaire OSV Scanner depuis les releases GitHub dans le job.

Releases : [https://github.com/google/osv-scanner/releases](https://github.com/google/osv-scanner/releases)

```yaml
osv-scan-shell:
  stage: audit
  tags:
    - shell      # cible le runner shell
  script:
    # Définir la version à utiliser
    - export OSV_VERSION="v2.3.3"
    # Télécharger le binaire linux amd64
    - curl -fsSL
        "https://github.com/google/osv-scanner/releases/download/${OSV_VERSION}/osv-scanner_linux_amd64"
        -o osv-scanner
    # Rendre le binaire exécutable
    - chmod +x osv-scanner
    # Lancer le scan
    - ./osv-scanner scan -L package-lock.json
  allow_failure: true
```

> **Pourquoi télécharger le binaire plutôt qu'une image ?** Un runner shell exécute les commandes directement sur la machine hôte, sans Docker. On ne peut pas utiliser `image:` dans un job shell — il faut donc installer l'outil manuellement dans le job.

**Avec rapport JSON et artefact :**

```yaml
osv-scan-shell:
  stage: audit
  tags:
    - shell
  script:
    - export OSV_VERSION="v2.3.3"
    - curl -fsSL
        "https://github.com/google/osv-scanner/releases/download/${OSV_VERSION}/osv-scanner_linux_amd64"
        -o osv-scanner
    - chmod +x osv-scanner
    - ./osv-scanner scan -L package-lock.json --format json > osv-report.json || true
  allow_failure: true
  artifacts:
    paths:
      - osv-report.json
```

> **Tip :** pour éviter de re-télécharger le binaire à chaque pipeline, on peut le mettre en cache GitLab ou le pré-installer sur la machine runner. Dans un contexte de lab, le téléchargement à la volée est suffisant.

---

# PHASE 2 — Outils à périmètre élargi

## Snyk

### Présentation

**Snyk** est une plateforme commerciale (avec un free tier) qui couvre :
- L'analyse des **dépendances** (Open Source)
- L'analyse du **code source** (Snyk Code — SAST)
- Les **images Docker**
- Les fichiers **IaC** (Terraform, Kubernetes...)

Snyk se distingue par sa capacité à proposer des **correctifs automatiques** (pull requests de mise à jour) et une interface développeur très soignée.

### Intégration GitLab (native)

Snyk propose une intégration native GitLab qui surveille automatiquement les dépôts et crée des merge requests de correctifs.

Référence : [https://snyk.io/fr/integrations/gitlab/](https://snyk.io/fr/integrations/gitlab/)

> Cette intégration se configure côté Snyk (pas dans `.gitlab-ci.yml`) : Snyk surveille le dépôt GitLab et ouvre des MR de mise à jour dès qu'une vulnérabilité est corrigée upstream.

### Intégration dans le pipeline CI/CD (Snyk CLI)

Pour un contrôle plus fin dans le pipeline, utiliser la **Snyk CLI** :

Référence : [https://docs.snyk.io/developer-tools/snyk-ci-cd-integrations/use-snyk-code-in-the-ci-cd-pipeline](https://docs.snyk.io/developer-tools/snyk-ci-cd-integrations/use-snyk-code-in-the-ci-cd-pipeline)

```yaml
snyk-scan:
  stage: audit
  image: node:18
  script:
    - npm install -g snyk
    # Authentification via variable CI/CD GitLab (SNYK_TOKEN)
    - snyk auth $SNYK_TOKEN
    # Analyse des dépendances
    - snyk test --severity-threshold=high
    # Analyse du code source (Snyk Code)
    - snyk code test
  allow_failure: true
```

> **`SNYK_TOKEN`** : token d'API Snyk à configurer dans **GitLab > Settings > CI/CD > Variables**. Ne jamais le mettre en clair dans le fichier `.gitlab-ci.yml`.

> **Live coding** : démonstration en direct de la configuration Snyk et de l'interprétation des résultats.

---

## SonarQube

### Présentation

**SonarQube** est la référence open-source pour l'analyse statique de code. Il détecte :
- Les **bugs** et **code smells** (mauvaises pratiques)
- Les **vulnérabilités de sécurité** (OWASP Top 10)
- La **couverture de tests**
- La **dette technique**

### Modes d'utilisation

| Mode | Description | Usage |
|---|---|---|
| **SonarCloud** | SaaS (cloud) | Projets publics gratuits, privés payants |
| **SonarQube Server** | On-premise (auto-hébergé) | Entreprise, données sensibles |
| **Extension IDE** | SonarLint (VS Code, IntelliJ...) | Analyse en temps réel pendant le développement |

### Limitations de la version Community (on-premise)

La version **Community** (gratuite) est limitée :
- Analyse de **1 seule branche** (pas d'analyse des feature branches ou MR)
- Pas de rapports de sécurité avancés (disponibles en Developer Edition+)
- Pas d'intégration native GitLab (decoration des MR) — disponible à partir de Developer Edition

Pour notre lab, la version Community est suffisante pour découvrir l'outil.

### Lancer SonarQube en local

SonarQube est déjà ajouté dans `compose.yml`. Le démarrer :

```bash
docker compose up -d sonarqube
```

Accéder à l'interface : [http://localhost:9000](http://localhost:9000)

Identifiants par défaut : `admin` / `admin` (changer le mot de passe à la première connexion).

> **Note système :** SonarQube utilise Elasticsearch en interne. Sur Linux, il peut être nécessaire d'augmenter la limite de mémoire virtuelle :
> ```bash
> sudo sysctl -w vm.max_map_count=262144
> ```

### Créer un projet et générer un token

1. Dans SonarQube : **Projects > Create project > Manually**
2. Donner un nom et une clé au projet (ex: `pipeline-cicd-nb`)
3. **Project Settings > Analysis Method** : choisir **With GitLab CI**
4. Générer un **Project Analysis Token** (à copier)

### Analyse locale (sans pipeline)

Pour tester rapidement sans pipeline :

```bash
docker run --rm \
  --network devops-lab_default \
  -v "$(pwd):/usr/src" \
  sonarsource/sonar-scanner-cli \
  -Dsonar.projectKey=pipeline-cicd-nb \
  -Dsonar.sources=. \
  -Dsonar.host.url=http://sonarqube:9000 \
  -Dsonar.token=<votre-token>
```

> On utilise `--network devops-lab_default` pour que le scanner puisse joindre SonarQube via son nom de service Docker.

### Intégration dans le pipeline GitLab CI

Ajouter le token SonarQube comme variable CI/CD dans GitLab :
**Settings > CI/CD > Variables** → `SONAR_TOKEN` = `<votre-token>`

Référence : [https://docs.sonarsource.com/sonarqube-server/9.9/devops-platform-integration/gitlab-integration/](https://docs.sonarsource.com/sonarqube-server/9.9/devops-platform-integration/gitlab-integration/)

Ajouter un fichier `sonar-project.properties` à la racine du projet :

```properties
sonar.projectKey=pipeline-cicd-nb
sonar.sources=.
sonar.exclusions=node_modules/**
sonar.host.url=http://sonarqube:9000
```

Ajouter le job dans `.gitlab-ci.yml` :

```yaml
sonarqube-check:
  stage: audit
  image:
    name: sonarsource/sonar-scanner-cli:latest
    entrypoint: [""]
  variables:
    SONAR_USER_HOME: "${CI_PROJECT_DIR}/.sonar"  # Cache de l'analyse
    GIT_DEPTH: "0"  # Récupérer tout l'historique git (requis par SonarQube)
  cache:
    key: "${CI_JOB_NAME}"
    paths:
      - .sonar/cache
  script:
    - sonar-scanner -Dsonar.qualitygate.wait=true
  allow_failure: true
  rules:
    # Lancer l'analyse uniquement sur la branche main ou lors d'une MR
    - if: $CI_COMMIT_REF_NAME == 'main' || $CI_PIPELINE_SOURCE == 'merge_request_event'
```

> **`GIT_DEPTH: "0"`** : par défaut GitLab CI fait un clone superficiel (shallow clone). SonarQube a besoin de l'historique complet pour calculer les métriques de nouveaux problèmes vs problèmes existants.

> **`sonar.qualitygate.wait=true`** : le scanner attend que SonarQube ait fini l'analyse et vérifie le **Quality Gate** (seuils de qualité configurés dans SonarQube). Si le Quality Gate échoue, le job échoue. Combiné à `allow_failure: true`, le pipeline reste vert mais le résultat est visible.

> **`network_mode`** : si SonarQube tourne dans le même Docker Compose que le runner, s'assurer que `network_mode = "devops-lab_default"` est bien configuré dans `docker-config.toml` (voir [1-BASE-PIPELINE.md](1-BASE-PIPELINE.md) Etape 0.5) — sinon le scanner ne pourra pas joindre `sonarqube:9000`.

---

## Recap — Pipeline complet avec SAST

```yaml
stages:
  - build
  - test
  - audit

# --- build ---
build-app:
  stage: build
  tags: [docker]
  script: [npm install]

# --- test ---
unit-test-job:
  stage: test
  tags: [docker]
  script: [npm run test]

# --- audit ---
npm-audit-job:
  stage: audit
  tags: [docker]
  script:
    - npm install npm-audit-html
    - npm audit --json | npm-audit-html --output npm-audit-report.html
  allow_failure: true
  artifacts:
    paths: [npm-audit-report.html]

trivy-scan:
  stage: audit
  image:
    name: docker.io/aquasec/trivy:latest
    entrypoint: [""]
  script:
    - trivy fs --scanners vuln --format table .
  allow_failure: true

osv-scan:
  stage: audit
  image:
    name: ghcr.io/google/osv-scanner:latest
    entrypoint: [""]
  script:
    - osv-scanner scan -L package-lock.json
  allow_failure: true

sonarqube-check:
  stage: audit
  image:
    name: sonarsource/sonar-scanner-cli:latest
    entrypoint: [""]
  variables:
    SONAR_USER_HOME: "${CI_PROJECT_DIR}/.sonar"
    GIT_DEPTH: "0"
  cache:
    key: "${CI_JOB_NAME}"
    paths: [.sonar/cache]
  script:
    - sonar-scanner -Dsonar.qualitygate.wait=true
  allow_failure: true
  rules:
    - if: $CI_COMMIT_REF_NAME == 'main' || $CI_PIPELINE_SOURCE == 'merge_request_event'
```
