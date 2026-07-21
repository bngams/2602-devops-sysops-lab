# Déploiement Continu (CD) — Conteneurisation et registries Docker

Suite de [3-CD-ENVIRONMENTS.md](3-CD-ENVIRONMENTS.md) (et éventuellement [3.5-CD-SSH-SERVER.md](3.5-CD-SSH-SERVER.md)) — on sait provisionner une infrastructure AWS avec Terraform et déployer un fichier statique via `user_data`. On va maintenant passer à l'étape suivante : **packager l'application dans une image Docker** et la déployer comme un conteneur.

---

## Objectif final

```text
Commit  →  build image Docker  →  push registry  →  deploy conteneur  →  URL live
```

L'**image Docker** devient l'artefact central du pipeline : on la construit une fois, on la pousse dans une registry, et n'importe quel environnement peut la déployer de façon identique.

---

## PHASE 0 — Delivery vs Deployment : les concepts

Avant de toucher au code, il faut clarifier deux termes souvent confondus.

### Continuous Delivery

L'artefact (ici : une image Docker) est **automatiquement buildé, testé et prêt à être déployé** après chaque commit. Mais le déploiement en production nécessite une **validation humaine** — un clic, une approbation.

```text
commit → build → test → image prête → [intervention humaine] → deploy
```

### Continuous Deployment

Tout est automatique, de bout en bout. Chaque commit validé par les tests est **déployé automatiquement**, sans intervention humaine.

```text
commit → build → test → image prête → deploy automatique
```

> La distinction est organisationnelle autant que technique. Beaucoup d'entreprises font du **Continuous Delivery** (l'image est prête, le déploiement en prod reste manuel) mais du **Continuous Deployment** sur les environnements de review/staging.

### L'artefact du CD conteneurisé

Dans les TP précédents, l'artefact était un fichier `index.html` copié directement sur l'EC2. Dans un pipeline conteneurisé, l'artefact est une **image Docker** :

| Avant | Maintenant |
|---|---|
| Fichier `index.html` copié via `user_data` | Image Docker `nginx + index.html` |
| Dépendante de la config de l'EC2 | Portable, identique partout |
| Mise à jour = recréer l'EC2 | Mise à jour = `docker pull + docker run` |
| Un seul environnement possible | N conteneurs, N environnements |

---

# PHASE 1 — Conteneuriser l'application

## Etape 1 — Écrire le Dockerfile

### Pourquoi pas Node.js ?

Notre `index.html` utilise les fonctions de `operations.js` — mais ce JavaScript s'exécute **dans le navigateur**, pas sur le serveur. Le serveur n'a qu'un seul rôle : servir le fichier HTML statique.

Un serveur Node.js serait donc inutilement lourd. On utilise **nginx** : un serveur web ultra-léger, conçu pour servir des fichiers statiques, largement utilisé en production.

| Image | Taille | Usage |
|---|---|---|
| `node:18` | ~1 Go | Exécuter du JavaScript côté serveur |
| `nginx:alpine` | ~25 Mo | Servir des fichiers statiques |

### Créer le Dockerfile

À la racine du projet (même dossier que `index.html`) :

```dockerfile
# Image de base : nginx dans sa variante Alpine Linux (légère)
FROM nginx:alpine

# Copier index.html dans le dossier par défaut de nginx
# nginx sert automatiquement les fichiers depuis /usr/share/nginx/html/
COPY index.html /usr/share/nginx/html/index.html

# Exposer le port 80 (documentation — nginx écoute sur 80 par défaut)
EXPOSE 80
```

> **`FROM nginx:alpine`** : on part d'une image existante qui contient déjà nginx installé et configuré. `alpine` est une distribution Linux minimaliste (~5 Mo), ce qui rend l'image finale très légère.

> **`COPY`** : copie un fichier depuis le contexte de build (votre dossier local) dans l'image. Ici on copie `index.html` dans le dossier que nginx surveille automatiquement.

---

## Etape 2 — Builder et tester l'image en local

### Construire l'image

```bash
# Se placer à la racine du projet (là où se trouve le Dockerfile)
docker build -t devops-lab:local .
```

- **`-t devops-lab:local`** : nom (`devops-lab`) et tag (`local`) de l'image
- **`.`** : le "contexte de build" — le dossier depuis lequel Docker copie les fichiers

On doit voir :
```text
Successfully built xxxxxxxx
Successfully tagged devops-lab:local
```

### Lancer le conteneur

```bash
docker run -d -p 8080:80 --name devops-lab-test devops-lab:local
```

- **`-d`** : détaché (le conteneur tourne en arrière-plan)
- **`-p 8080:80`** : expose le port 80 du conteneur sur le port 8080 de votre machine
- **`--name`** : nom du conteneur pour le retrouver facilement

Ouvrir [http://localhost:8080](http://localhost:8080) → la calculatrice doit s'afficher.

### Arrêter et supprimer le conteneur

```bash
docker stop devops-lab-test
docker rm devops-lab-test
```

### Ajouter un `.dockerignore`

Au `docker build`, Docker envoie **tout le dossier courant** au démon (le « contexte de build »). Si vous avez fait le [TP bonus E2E](2.5-BONUS-E2E.md), votre projet contient un `node_modules/` de plusieurs dizaines de Mo — envoyé à chaque build alors que le Dockerfile ne copie qu'`index.html`.

Créer un `.dockerignore` à la racine :

```text
node_modules
cypress
.git
*.md
```

> 💡 **Tester** — l'effet est spectaculaire avec le builder historique :
> ```bash
> DOCKER_BUILDKIT=0 docker build -t test .
> ```
> ```
> Sending build context to Docker daemon  43.93MB     <- sans .dockerignore
> Sending build context to Docker daemon  152.6kB     <- avec
> ```
>
> ⚠️ **Nuance honnête** : avec **BuildKit** (le moteur par défaut depuis Docker 23), vous ne verrez presque pas de différence sur ce Dockerfile. BuildKit est plus malin — il analyse les `COPY` et ne transfère que les fichiers réellement nécessaires. Le `.dockerignore` reste néanmoins une bonne pratique :
>
> - il protège dès qu'un `COPY . .` traîne dans le Dockerfile (très courant — voir le multi-stage en fin de TP), et là le gain redevient énorme ;
> - il **évite d'embarquer par accident** un `.git`, un `.env` ou des clés dans l'image — un incident de sécurité classique.

### Mettre à jour `.gitignore`

Rien à ajouter pour Docker — il ne génère pas de fichiers locaux à exclure. Versionner le Dockerfile et le `.dockerignore` :

```bash
git add Dockerfile
git commit -m ":whale: add Dockerfile with nginx"
git push
```

---

# PHASE 2 — Pipeline CI : build et push de l'image

## Etape 3 — Activer Docker dans le runner GitLab

Pour que le pipeline puisse exécuter des commandes `docker build` et `docker push`, le runner Docker doit avoir accès au **socket Docker** de la machine hôte.

### Pourquoi ?

Par défaut, les jobs s'exécutent dans des conteneurs isolés qui n'ont pas accès à Docker. Il existe deux approches pour leur en donner :

| Approche | Principe | Usage |
|---|---|---|
| **Docker-in-Docker (DinD)** | Un démon Docker tourne à l'intérieur du conteneur | Isolation totale, plus complexe |
| **Socket binding** | Le conteneur partage le socket `/var/run/docker.sock` de l'hôte | Plus simple, suffisant pour un lab |

On utilise le **socket binding** — c'est l'approche la plus simple et elle est déjà partiellement configurée dans notre lab (le socket est monté dans le runner, voir note dans `1-BASE-PIPELINE.md`).

### Modifier `docker-config.toml`

Éditer `gitlab-runner/docker-config.toml` et s'assurer que la section `[runners.docker]` contient :

```toml
[runners.docker]
  image = "node:18"
  network_mode = "devops-lab_default"

  # Monte le socket Docker de l'hôte dans le conteneur du job
  # Permet au job d'exécuter des commandes docker (build, push, run...)
  volumes = ["/var/run/docker.sock:/var/run/docker.sock", "/cache"]
```

> **`/var/run/docker.sock`** : le socket Unix par lequel le CLI `docker` communique avec le démon Docker. En le montant dans le conteneur du job, le job peut piloter Docker sur l'hôte comme s'il y avait un Docker local.

> **`/cache`** : volume pour le cache GitLab Runner (artifacts, cache npm...).

Redémarrer le runner pour appliquer :

```bash
docker compose restart gitlab-runner-docker
```

Vérifier en lançant un job de test avec `docker info` dans le script.

---

## Etape 4 — Push vers la GitLab Container Registry

GitLab intègre une **Container Registry** privée pour chaque projet — aucune configuration AWS nécessaire. C'est l'endroit idéal pour commencer : les variables de connexion sont prédéfinies automatiquement par GitLab dans chaque pipeline.

### Variables prédéfinies utiles

| Variable | Contenu |
|---|---|
| `CI_REGISTRY` | Adresse de la registry GitLab (`registry.gitlab.com` ou votre instance) |
| `CI_REGISTRY_IMAGE` | Chemin complet de l'image pour ce projet |
| `CI_REGISTRY_USER` | Utilisateur pour s'authentifier |
| `CI_REGISTRY_PASSWORD` | Token d'accès (valide le temps du job) |
| `CI_COMMIT_REF_SLUG` | Nom de la branche en version slug (ex: `feature-update-ui`) |

> Aucune variable à configurer manuellement — GitLab les injecte automatiquement dans chaque job.

### Ajouter le job dans `.gitlab-ci.yml`

```yaml
stages:
  - build
  - test
  - audit
  - package      # ← nouveau stage
  - deploy
  - destroy

# ... (jobs CI existants inchangés) ...

# ============================================================
# Package — Build et push de l'image Docker
# ============================================================

docker-build:
  stage: package
  image: docker:latest        # image Docker officielle (contient le CLI docker)
  services:
    - docker:dind             # service Docker-in-Docker si besoin (fallback)
  tags:
    - docker
  before_script:
    # S'authentifier sur la GitLab Container Registry
    - docker login -u "$CI_REGISTRY_USER" -p "$CI_REGISTRY_PASSWORD" "$CI_REGISTRY"
  script:
    # Construire l'image avec deux tags :
    # - un tag par branche (pour retrouver l'image d'une MR)
    # - "latest" (pour toujours avoir la dernière version de main)
    - docker build -t "$CI_REGISTRY_IMAGE:$CI_COMMIT_REF_SLUG" .
    - docker push "$CI_REGISTRY_IMAGE:$CI_COMMIT_REF_SLUG"
    # Tagger et pousser "latest" uniquement sur main
    - |
      if [ "$CI_COMMIT_REF_NAME" = "main" ]; then
        docker tag "$CI_REGISTRY_IMAGE:$CI_COMMIT_REF_SLUG" "$CI_REGISTRY_IMAGE:latest"
        docker push "$CI_REGISTRY_IMAGE:latest"
      fi
  rules:
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'
    - if: $CI_COMMIT_REF_NAME == 'main'
```

> **Tag par branche** : `registry.gitlab.local/mon-groupe/mon-projet:feature-update-ui`. Chaque MR a son image propre — on peut déployer exactement la version correspondant à la branche, pas juste "la dernière".

### Vérifier dans GitLab

Après le pipeline : **Deploy > Container Registry** dans le projet GitLab → l'image doit apparaître avec son tag.

---

## Etape 5 — Push vers AWS ECR

### Pourquoi ECR devient obligatoire pour un déploiement AWS ?

La GitLab Registry est pratique pour stocker les images, mais elle pose des problèmes dès qu'on déploie sur des services AWS managés comme **ECS** :

- ECS doit **puller l'image** au moment du déploiement — depuis un réseau AWS, pas votre réseau local
- Puller depuis une registry externe (GitLab) implique des identifiants, de la latence réseau, et une dépendance à un service tiers
- **ECR** (Elastic Container Registry) est natif AWS : même réseau, IAM roles, zéro latence, intégration native ECS

```text
GitLab Registry  →  OK pour stocker / partager
AWS ECR          →  Obligatoire pour déployer sur ECS (même réseau, IAM natif)
```

### Créer un repository ECR

Dans la console AWS : **ECR > Create repository**

- **Visibility** : Private
- **Repository name** : `devops-lab`
- Copier l'**URI** du repository (format : `<account-id>.dkr.ecr.<region>.amazonaws.com/devops-lab`)

Ou via AWS CLI :

```bash
aws ecr create-repository \
  --repository-name devops-lab \
  --region eu-west-3
```

### Ajouter la variable ECR dans GitLab CI

Dans **Settings > CI/CD > Variables** :

| Variable | Valeur |
|---|---|
| `ECR_REGISTRY` | `<account-id>.dkr.ecr.eu-west-3.amazonaws.com` |
| `ECR_REPOSITORY` | `devops-lab` |

### Ajouter le job push ECR dans `.gitlab-ci.yml`

```yaml
docker-push-ecr:
  stage: package
  image: docker:latest
  tags:
    - docker
  before_script:
    # Installer AWS CLI dans l'image docker (Alpine)
    - apk add --no-cache aws-cli
    # Authentification ECR : aws génère un token Docker temporaire (valable 12h)
    - aws ecr get-login-password --region eu-west-3 |
        docker login --username AWS --password-stdin "$ECR_REGISTRY"
  script:
    # Rebuilder ou retagger l'image depuis la GitLab Registry
    - docker pull "$CI_REGISTRY_IMAGE:$CI_COMMIT_REF_SLUG"
    - docker tag  "$CI_REGISTRY_IMAGE:$CI_COMMIT_REF_SLUG"
                  "$ECR_REGISTRY/$ECR_REPOSITORY:$CI_COMMIT_REF_SLUG"
    - docker push "$ECR_REGISTRY/$ECR_REPOSITORY:$CI_COMMIT_REF_SLUG"
  needs:
    - job: docker-build    # attendre que l'image soit dans la GitLab Registry
  rules:
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'
    - if: $CI_COMMIT_REF_NAME == 'main'
```

> **`aws ecr get-login-password`** : génère un token d'authentification Docker temporaire (valable 12h). C'est la méthode officielle AWS — on ne stocke jamais de mot de passe ECR en dur.

> **`needs`** : ce job attend la fin de `docker-build` avant de démarrer. L'image est déjà dans la GitLab Registry, on la retague et on la pousse vers ECR — pas besoin de rebuilder.

---

# PHASE 3 — Déploiement conteneurisé : EC2 vs ECS

Maintenant que l'image est dans ECR, deux approches s'offrent à nous pour la déployer.

---

## Comparaison : EC2 + Docker vs ECS Fargate

```mermaid
graph LR
  subgraph "Option A — EC2 + Docker"
    A1[Terraform] --> A2[EC2 instance]
    A2 --> A3[Docker installé sur EC2]
    A3 --> A4[docker pull ECR]
    A4 --> A5[docker run nginx]
  end

  subgraph "Option B — ECS Fargate"
    B1[Terraform] --> B2[ECS Cluster]
    B2 --> B3[Task Definition\nimage ECR]
    B3 --> B4[ECS Service\nN conteneurs]
    B4 --> B5[ALB optionnel]
  end
```

| Critère | EC2 + Docker | ECS Fargate |
|---|---|---|
| **Complexité Terraform** | Faible | Moyenne |
| **Gestion de l'OS** | Vous (mises à jour, sécurité) | AWS (serverless) |
| **Scalabilité** | Manuelle | Automatique |
| **Redéploiement** | Complexe (SSH ou recréation EC2) | Simple (`terraform apply` suffit) |
| **Coût** | EC2 t2.micro ~$9/mois | Fargate ~$0.04/vCPU/heure |
| **Idéal pour** | Lab, simplicité, débogage | Production, scalabilité |

---

## Option A — EC2 + Docker (Terraform)

### Principe

On réutilise la configuration Terraform de [3-CD-ENVIRONMENTS.md](3-CD-ENVIRONMENTS.md) en adaptant le `user_data` : au lieu de copier `index.html` directement, on installe Docker et on lance l'image depuis ECR.

### Adapter `ops/terraform/main.tf`

Modifier le bloc `user_data` de la ressource `aws_instance` :

```hcl
user_data = <<-EOF
  #!/bin/bash
  # Installer Docker
  yum update -y
  yum install -y docker
  systemctl enable docker
  systemctl start docker

  # Authentification ECR
  aws ecr get-login-password --region ${var.aws_region} | \
    docker login --username AWS --password-stdin ${var.ecr_registry}

  # Puller et lancer le conteneur nginx
  docker pull ${var.ecr_registry}/${var.ecr_repository}:${var.env_name}
  docker run -d -p 80:80 --name app \
    ${var.ecr_registry}/${var.ecr_repository}:${var.env_name}
EOF
```

> Ajouter les variables `ecr_registry` et `ecr_repository` dans `variables.tf` et les passer via `TF_VAR_*` dans GitLab CI.

### Problème : `user_data` ne se relance pas

**`user_data` est exécuté une seule fois**, au premier démarrage de l'EC2. Si on re-`terraform apply` avec une nouvelle image, l'EC2 ne redémarre pas et le conteneur n'est pas mis à jour.

**Solutions possibles :**

| Solution | Principe | Inconvénient |
|---|---|---|
| `terraform taint` | Marque l'EC2 pour recréation au prochain apply | Downtime de ~2 minutes |
| SSH dans le pipeline | Le pipeline se connecte à l'EC2 et fait `docker pull + restart` | Nécessite la clé SSH en variable CI |
| Passer à ECS | Déléguer le redéploiement à AWS | Plus de complexité initiale |

**Ressources :**
- [Terraform `aws_instance` user_data](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/instance#user_data)
- [Terraform `taint` (remplacé par `-replace`)](https://developer.hashicorp.com/terraform/cli/commands/plan#replace-address)

---

## Option B — ECS Fargate (Terraform)

### Principe

**ECS** (Elastic Container Service) est le service AWS dédié à l'orchestration de conteneurs. **Fargate** est son mode d'exécution "serverless" : AWS gère les serveurs sous-jacents, on ne voit que les conteneurs.

```text
Task Definition  =  "quelle image lancer, avec quels paramètres"
ECS Service      =  "maintenir N tâches vivantes en permanence"
ECS Cluster      =  "le groupe logique qui contient les services"
```

Avantage clé pour le CD : **changer l'image dans la Task Definition + `terraform apply`** suffit pour redéployer — ECS arrête les anciens conteneurs et lance les nouveaux automatiquement.

### Squelette Terraform

Créer `ops/terraform/ecs.tf` :

```hcl
# --- Cluster ECS ---
resource "aws_ecs_cluster" "main" {
  name = "devops-lab-${var.env_name}"
}

# --- Task Definition ---
# Décrit le conteneur à lancer : image, port, ressources CPU/mémoire
resource "aws_ecs_task_definition" "app" {
  family                   = "devops-lab-${var.env_name}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"    # 0.25 vCPU
  memory                   = "512"    # 512 Mo RAM
  execution_role_arn       = aws_iam_role.ecs_execution.arn

  container_definitions = jsonencode([{
    name  = "app"
    image = "${var.ecr_registry}/${var.ecr_repository}:${var.env_name}"
    portMappings = [{
      containerPort = 80
      protocol      = "tcp"
    }]
  }])
}

# --- ECS Service ---
# Maintient 1 tâche vivante en permanence
resource "aws_ecs_service" "app" {
  name            = "devops-lab-${var.env_name}"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app.arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = [var.subnet_id]
    security_groups  = [aws_security_group.web.id]
    assign_public_ip = true
  }
}

# --- IAM Role pour ECS ---
# Permet à ECS de puller l'image depuis ECR
resource "aws_iam_role" "ecs_execution" {
  name = "devops-lab-ecs-execution-${var.env_name}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ecs_execution" {
  role       = aws_iam_role.ecs_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
```

> **`execution_role_arn`** : ECS a besoin d'un rôle IAM pour puller l'image depuis ECR et écrire les logs dans CloudWatch. `AmazonECSTaskExecutionRolePolicy` est la policy AWS prédéfinie pour ça.

> **`network_mode: awsvpc`** : chaque tâche Fargate reçoit sa propre interface réseau — nécessaire pour Fargate.

### Redéployer une nouvelle image

Avec ECS, mettre à jour l'image = changer le tag dans la Task Definition + `terraform apply`. ECS fait le reste (rolling update) :

```bash
# Dans le pipeline, après docker push ECR :
terraform apply -auto-approve
# → nouvelle Task Definition créée avec le nouveau tag
# → ECS lance un nouveau conteneur, arrête l'ancien
# → zéro downtime (si desired_count > 1)
```

**Ressources :**
- [Terraform ECS — Getting Started](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ecs_service)
- [AWS ECS Fargate Tutorial](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/getting-started-fargate.html)
- [Exemple complet Terraform ECS](https://github.com/terraform-aws-modules/terraform-aws-ecs)
- [AWS ECS + GitLab CI — guide officiel GitLab](https://docs.gitlab.com/ee/ci/cloud_deployment/)

---

## Recap — Pipeline complet conteneurisé

```yaml
stages:
  - build       # npm install
  - test        # npm test
  - audit       # trivy, npm audit
  - package     # docker build + push GitLab Registry + push ECR
  - deploy      # terraform apply (EC2 ou ECS)
  - destroy     # terraform destroy (sur fermeture MR)
```

```mermaid
sequenceDiagram
    participant Dev as Développeur
    participant GL as GitLab CI
    participant GR as GitLab Registry
    participant ECR as AWS ECR
    participant TF as Terraform
    participant AWS as AWS (EC2 ou ECS)

    Dev->>GL: git push + MR ouverte
    GL->>GL: build + test + audit
    GL->>GL: docker build
    GL->>GR: docker push (tag branche)
    GL->>ECR: docker push (tag branche)
    GL->>TF: terraform apply
    TF->>AWS: provisionner + déployer image ECR
    AWS-->>Dev: URL live dans la MR

    Dev->>GL: Merge MR
    GL->>TF: terraform destroy
    TF->>AWS: ressources supprimées
```

---

## Bonus — Aller plus loin

### ALB devant ECS

Ajouter un **Application Load Balancer** devant le service ECS pour avoir une URL stable (pas une IP qui change) et pouvoir scaler horizontalement :

- [Terraform `aws_lb`](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lb)
- [ECS + ALB Terraform example](https://github.com/terraform-aws-modules/terraform-aws-ecs/tree/master/examples/complete)

### Multi-stage Dockerfile (optimisation)

Pour une app avec une étape de build (TypeScript, React...) :

```dockerfile
# Etape 1 : build (image lourde avec tous les outils)
FROM node:18-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Etape 2 : image finale (légère, sans node_modules de dev)
FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
```

### Scan de l'image Docker dans le pipeline

Ajouter Trivy pour scanner l'image avant de la pousser :

```yaml
docker-scan:
  stage: package
  image:
    name: docker.io/aquasec/trivy:latest
    entrypoint: [""]
  script:
    - trivy image --severity HIGH,CRITICAL "$CI_REGISTRY_IMAGE:$CI_COMMIT_REF_SLUG"
  needs: [docker-build]
  allow_failure: true
```
