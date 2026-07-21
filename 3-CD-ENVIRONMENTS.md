# Déploiement Continu (CD) — Environnements à la demande sur AWS avec Terraform

Suite de [2-SAST.md](2-SAST.md) — le pipeline sait maintenant construire, tester et auditer l'application. On va maintenant **la déployer automatiquement** sur une infrastructure cloud réelle.

> 💡 **TP bonus disponible** : [2.5-BONUS-E2E.md](2.5-BONUS-E2E.md) ajoute des tests End-to-End avec Cypress avant cette étape. Il est **optionnel** et ne change rien ici : tous les fichiers restent à la racine, et `index.html` reste autoportant — il s'affiche donc aussi bien servi par Apache (ce TP) que par le serveur Express du TP bonus.

---

## Objectif final

À la fin de ce TP, chaque **branche de fonctionnalité** disposera de son propre environnement de test sur AWS, créé automatiquement et détruit dès que la branche est fusionnée.

```text
Nouvelle branche  =>  push  =>  MR ouverte  =>  pipeline  =>  URL live dans GitLab
Modification      =>  push  =>  pipeline se relance       =>  URL mise a jour
MR mergee/fermee  =>                                      =>  destroy automatique
```

```mermaid
sequenceDiagram
    participant Dev as Développeur
    participant GL as GitLab
    participant TF as Terraform (CI)
    participant AWS as AWS EC2

    Dev->>GL: git push feature/update-ui
    Dev->>GL: Ouvre une Merge Request
    GL->>TF: pipeline merge_request_event
    TF->>AWS: terraform apply
    AWS-->>TF: IP publique allouée
    TF-->>GL: DEPLOY_URL=http://x.x.x.x
    GL-->>Dev: ✅ Bouton "View deployment" dans la MR

    Dev->>GL: git push (nouveau commit)
    GL->>TF: pipeline relancé
    TF->>AWS: terraform apply (mise à jour)
    AWS-->>GL: environnement mis à jour

    Dev->>GL: Merge la MR
    GL->>TF: terraform destroy
    TF->>AWS: suppression EC2 + EIP + SG
    AWS-->>GL: 🗑 Environnement supprimé
```

---

## Stack technique

| Outil | Rôle |
|---|---|
| **Terraform** | Provisionner l'infrastructure AWS (EC2, réseau, IP) |
| **AWS EC2** | Serveur qui héberge l'application |
| **Apache (httpd)** | Serveur web sur l'EC2, sert `index.html` |
| **GitLab Environments** | Suivre les environnements actifs, afficher les URLs dans l'interface |
| **S3 (backend Terraform)** | Stocker l'état Terraform à distance pour que le pipeline y ait accès |

---

# PHASE 0 — Préparer l'application à déployer

Avant de toucher à AWS ou Terraform, ajoutons à notre projet une page web simple qui sera déployée sur l'environnement. Cela nous donnera quelque chose de concret à regarder une fois l'environnement créé.

## Etape 0 — Ajouter `index.html` au projet

Copier le fichier [index.html](assets/attachments/index.html) fourni à la racine de votre projet (le même dossier que `operations.js`).

> Ce fichier reprend les fonctions mathématiques de `operations.js` et les expose sous forme d'une calculatrice interactive. C'est exactement le même code qui est testé dans le pipeline — la boucle CI/CD est bouclée : on teste le code, puis on le déploie.

### Versionner et pousser

Comme pour les premiers fichiers du projet :

```bash
git add index.html
git commit -m ":sparkles: add index.html for deployment"
git push
```

Vérifier dans GitLab que le fichier est bien présent dans le dépôt.

---

# PHASE 1 — Préparer et tester la configuration Terraform en local

Avant de toucher au pipeline GitLab, on va **écrire et tester la configuration Terraform localement**. C'est l'approche la plus pédagogique : on comprend ce que fait Terraform sans la complexité du pipeline CI/CD, et on peut corriger les erreurs rapidement depuis son terminal.

> **Prérequis :** Terraform doit être installé localement. Télécharger sur [developer.hashicorp.com/terraform/install](https://developer.hashicorp.com/terraform/install). Vérifier avec `terraform version`.

---

## Etape 1 — Fichiers Terraform

### Organisation des fichiers

Créer un dossier `ops/terraform/` à la racine du projet :

```text
votre-projet/
├── index.html
├── operations.js
├── test.js
├── .gitlab-ci.yml
└── ops/
    └── terraform/
        ├── main.tf              ← ressources AWS à créer
        ├── variables.tf         ← déclaration des variables attendues
        ├── outputs.tf           ← valeurs à exposer après apply (ex: IP publique)
        └── terraform.tfvars     ← valeurs des variables (local uniquement, jamais commité)
```

> **Découpage Terraform :** dans un projet réel, on découpe souvent en modules réutilisables (`modules/ec2/`, `modules/network/`...) ou par environnement (`envs/staging/`, `envs/prod/`). Pour ce lab, un découpage en 3 fichiers plats suffit. Terraform lit **tous les fichiers `.tf`** d'un dossier — l'ordre des fichiers n'a pas d'importance, c'est Terraform qui résout les dépendances.

---

### `variables.tf` — Déclaration des variables

Ce fichier déclare les **variables d'entrée** que Terraform attend. Il ne contient pas les valeurs — seulement leur nom, type, et description. C'est l'équivalent d'une signature de fonction.

Créer `ops/terraform/variables.tf` :

```hcl
variable "aws_region" {
  description = "Région AWS cible"
  type        = string
  default     = "eu-west-3"
}

variable "aws_key_pair" {
  description = "Nom de la key pair EC2 pour accès SSH"
  type        = string
}

variable "env_name" {
  description = "Nom de l'environnement (ex: review-ma-branche)"
  type        = string
  default     = "review"
}

variable "instance_type" {
  description = "Type d'instance EC2"
  type        = string
  default     = "t2.micro"   # inclus dans le free tier AWS
}
```

on peut aussi ajouter les variables de connexion AWS 

```text
variable "aws_access_key" {
    description = "The AWS access key."
    type        = string
}

variable "aws_secret_key" {
    description = "The AWS secret access key."
    type        = string
}
```

---

### `main.tf` — Ressources AWS

Ce fichier décrit l'**infrastructure réelle** à créer. Terraform va lire ce fichier, le comparer à l'état connu (`tfstate`), et déterminer ce qu'il doit créer, modifier ou détruire.

Créer `ops/terraform/main.tf` :

```hcl
# --- Provider AWS ---
# Indique à Terraform quel fournisseur cloud utiliser.
# Les credentials AWS (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
# sont lus automatiquement depuis les variables d'environnement du système.
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
  # Pas de backend distant pour l'instant — le tfstate sera créé localement.
  # On ajoutera le backend S3 à l'étape 4.
}

provider "aws" {
  region = var.aws_region
}

# --- Récupérer l'AMI Amazon Linux 2023 la plus récente ---
# Plutôt que de coder en dur un ID d'AMI (qui change selon la région),
# on laisse Terraform chercher la dernière version disponible.
data "aws_ami" "amazon_linux" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-*-x86_64"]
  }
}

# --- Security Group ---
# Définit les règles réseau (firewall) pour l'EC2.
resource "aws_security_group" "web" {
  name        = "devops-lab-web-${var.env_name}"
  description = "Allow HTTP and SSH"

  # HTTP : accès public au serveur web
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  # SSH : accès administrateur (restreindre en production !)
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  # Tout le trafic sortant est autorisé (pour les mises à jour, yum, etc.)
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name        = "devops-lab-sg-${var.env_name}"
    Environment = var.env_name
    ManagedBy   = "Terraform"
  }
}

# --- Instance EC2 ---
resource "aws_instance" "web" {
  ami                    = data.aws_ami.amazon_linux.id
  instance_type          = var.instance_type
  key_name               = var.aws_key_pair
  vpc_security_group_ids = [aws_security_group.web.id]

  # user_data : script shell exécuté automatiquement au premier démarrage de l'EC2.
  # C'est ici qu'on installe Apache et qu'on déploie index.html — sans se connecter en SSH.
  user_data = <<-EOF
#!/bin/bash
yum update -y
yum install -y httpd
systemctl enable httpd
systemctl start httpd

# Déployer index.html dans le dossier web d'Apache
cat > /var/www/html/index.html << 'HTMLEOF'
${file("${path.module}/../../index.html")}
HTMLEOF

# Remplacer le placeholder de branche par le vrai nom d'environnement
sed -i 's/%%CI_COMMIT_REF_NAME%%/${var.env_name}/g' /var/www/html/index.html
EOF

  tags = {
    Name        = "devops-lab-${var.env_name}"
    Environment = var.env_name
    ManagedBy   = "Terraform"
  }
}

# --- Elastic IP ---
# Une IP publique fixe attachée à l'EC2.
# Sans ça, l'IP change à chaque redémarrage de l'instance.
resource "aws_eip" "web" {
  instance = aws_instance.web.id
  domain   = "vpc"

  tags = {
    Name        = "devops-lab-eip-${var.env_name}"
    Environment = var.env_name
    ManagedBy   = "Terraform"
  }
}
```

---

### `outputs.tf` — Valeurs exposées après apply

Après un `terraform apply`, Terraform peut afficher des valeurs calculées — comme l'IP publique attribuée par AWS. Ces outputs seront aussi utilisés plus tard par le pipeline pour construire l'URL de l'environnement.

Créer `ops/terraform/outputs.tf` :

```hcl
output "public_ip" {
  description = "Adresse IP publique de l'instance EC2"
  value       = aws_eip.web.public_ip
}

output "app_url" {
  description = "URL de l'application déployée"
  value       = "http://${aws_eip.web.public_ip}"
}
```

---

## Etape 2 — Chargement des variables : `terraform.tfvars`

`variables.tf` déclare les variables, mais ne contient pas leurs valeurs. Il faut les fournir quelque part. Terraform charge automatiquement un fichier nommé **`terraform.tfvars`** s'il existe dans le même dossier — pas besoin de l'indiquer en argument.

Créer `ops/terraform/terraform.tfvars` :

```hcl
aws_region   = "eu-west-3"
aws_key_pair = "devops-lab-key"   # nom de votre key pair dans AWS
env_name     = "local-test"
instance_type = "t2.micro" # ou meme t2.nano
```

> **Ce fichier ne doit jamais être commité dans git** — il contient des informations spécifiques à votre environnement local (et potentiellement sensibles). On va l'ajouter au `.gitignore` immédiatement.

### Ajouter au `.gitignore`

Ouvrir le `.gitignore` du projet et ajouter :

```text
# Terraform — fichiers locaux à ne jamais commiter
ops/terraform/terraform.tfvars
ops/terraform/.terraform/
ops/terraform/.terraform.lock.hcl
ops/terraform/terraform.tfstate
ops/terraform/terraform.tfstate.backup
ops/terraform/tfplan
```

> **`.terraform/`** : dossier créé par `terraform init`, contenant le provider AWS téléchargé (plusieurs Mo). Inutile de le versionner.
> **`terraform.tfstate`** : l'état local de l'infrastructure. Sensible et propre à chaque machine.

### Comment les variables seront chargées dans le pipeline ?

En local, on utilise `terraform.tfvars`. Dans le pipeline GitLab, ce fichier n'existera pas — mais Terraform a une autre convention : il lit automatiquement toutes les variables d'environnement préfixées `TF_VAR_`. On configurera ça à la phase suivante.

```text
Local   →  terraform.tfvars        (fichier, jamais commité)
Pipeline →  TF_VAR_aws_key_pair=…  (variable d'env GitLab CI)
```

---

### Créer une key pair AWS

La key pair permet de se connecter en SSH à l'EC2 (utile pour déboguer). Dans la console AWS :

**EC2 > Key Pairs > Create key pair**

- Nom : `devops-lab-key` *(doit correspondre à la valeur `aws_key_pair` dans `terraform.tfvars`)*
- Type : RSA, format `.pem`
- Télécharger et conserver le fichier `.pem` en lieu sûr

---

## Etape 3 — Tester en local

C'est le moment de faire tourner Terraform pour la première fois. Toutes les commandes sont à exécuter depuis le dossier `ops/terraform/`.

```bash
cd ops/terraform
```

### `terraform init` — Initialiser le projet

```bash
terraform init
```

Cette commande :
- Télécharge le **provider AWS** (plugin Terraform pour AWS) dans `.terraform/`
- Prépare le backend (ici local, le `tfstate` sera créé dans le dossier courant)

On doit voir : `Terraform has been successfully initialized!`

### `terraform plan` — Prévisualiser sans créer

```bash
terraform plan
```

Terraform lit `main.tf`, interroge AWS (avec vos credentials), et affiche **ce qu'il va créer** — sans rien modifier. C'est la commande à utiliser pour vérifier une configuration avant d'appliquer.

On doit voir quelque chose comme :
```text
Plan: 3 to add, 0 to change, 0 to destroy.
```
*(Security Group + EC2 + Elastic IP)*

> Si des erreurs apparaissent (credentials manquants, variable non définie...), les corriger avant de continuer.

### `terraform apply` — Créer l'infrastructure

```bash
terraform apply
```

Terraform affiche le plan et demande confirmation :

```text
Do you want to perform these actions? (yes/no)
```

Taper `yes`. Terraform crée les ressources AWS. À la fin :

```text
Apply complete! Resources: 3 added, 0 changed, 0 destroyed.

Outputs:
app_url   = "http://15.188.xxx.xxx"
public_ip = "15.188.xxx.xxx"
```

Attendre 1-2 minutes (Apache démarre au boot via `user_data`), puis ouvrir l'URL dans un navigateur.

### `terraform destroy` — Détruire l'infrastructure

Une fois les tests terminés, **toujours détruire l'environnement** :

```bash
terraform destroy
```

Terraform affiche ce qu'il va supprimer et demande confirmation. Taper `yes`.

> **Bonne pratique :** ne jamais laisser des ressources AWS allumées inutilement. Une EC2 t2.micro + Elastic IP non attachée = ~0.017$/heure, soit ~12$/mois.

---

## Etape 4 — Migrer vers un backend S3 (pour le pipeline)

Après le premier `terraform apply`, vous avez sans doute remarqué l'apparition d'un fichier `terraform.tfstate` dans le dossier `ops/terraform/`. C'est le **fichier d'état** de Terraform : il décrit précisément ce qui a été créé sur AWS (IDs des ressources, IPs, configurations...). Sans lui, Terraform ne sait pas ce qu'il a déjà provisionné.

En local ça fonctionne bien — le fichier est là, persistant, sur votre machine. Mais dans le pipeline GitLab, chaque job tourne dans un **conteneur éphémère** qui est détruit à la fin du job : le `tfstate` disparaît avec lui. Le job `terraform-destroy` n'aurait donc aucun moyen de retrouver ce que le job `terraform-apply` a créé.

Pour que le job `terraform-deploy` et le job `terraform-destroy` partagent le même état, il faut stocker le `tfstate` dans un endroit persistant : un **bucket S3**.

```text
Job "terraform apply"   →  lit + écrit tfstate  →  S3 bucket
Job "terraform destroy" →  lit tfstate          →  S3 bucket
```

### Créer le bucket S3

```bash
# Créer le bucket (le nom doit être unique globalement sur AWS)
aws s3api create-bucket \
  --bucket devops-lab-tfstate-<vos-initiales> \
  --region eu-west-3 \
  --create-bucket-configuration LocationConstraint=eu-west-3

# Activer le versioning : permet de récupérer un tfstate précédent en cas d'erreur
aws s3api put-bucket-versioning \
  --bucket devops-lab-tfstate-<vos-initiales> \
  --versioning-configuration Status=Enabled
```

### Ajouter le bloc `backend` dans `main.tf`

Modifier `ops/terraform/main.tf` — ajouter le bloc `backend "s3"` dans le bloc `terraform {}` :

```hcl
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }

  # Backend S3 : tfstate stocké à distance, accessible par tous les jobs du pipeline
  # Remplacer "devops-lab-tfstate-XX" par votre nom de bucket
  backend "s3" {
    bucket = "devops-lab-tfstate-<vos-initiales>"
    key    = "review-envs/terraform.tfstate"
    region = "eu-west-3"
  }
}
```

### Migrer l'état local vers S3

```bash
terraform init -migrate-state
```

Terraform détecte que le backend a changé et propose de copier le `tfstate` local vers S3 :

```text
Do you want to copy existing state to the new backend? (yes/no)
```

Taper `yes`. Le `tfstate` local est maintenant dans S3. Le fichier `terraform.tfstate` local peut être supprimé (il ne sera plus utilisé).

---

### Versionner les fichiers Terraform

```bash
git add ops/
git add .gitignore
git commit -m ":wrench: add Terraform configuration for review environments"
git push
```

> Vérifier que `terraform.tfvars` et `terraform.tfstate` **ne sont pas** dans le commit (`git status` doit les montrer en rouge ou ignorés).

---

# PHASE 2 — Connecter le pipeline GitLab

## Etape 5 — Variables CI/CD GitLab (AWS credentials)

Le pipeline GitLab va exécuter Terraform pour créer des ressources sur AWS. Terraform a donc besoin des **credentials AWS** et des variables de configuration — mais sans `terraform.tfvars` (qui reste local et non commité).

GitLab propose un système de **variables CI/CD** : on stocke les secrets une seule fois dans GitLab, et ils sont injectés automatiquement comme variables d'environnement dans chaque job.

Terraform lira automatiquement les variables préfixées `TF_VAR_` comme valeurs de ses variables de configuration.

Dans le projet GitLab : **Settings > CI/CD > Variables**, puis **Add variable** pour chacune :

| Variable | Valeur | Options |
|---|---|---|
| `AWS_ACCESS_KEY_ID` | Votre access key AWS | ✅ Masked |
| `AWS_SECRET_ACCESS_KEY` | Votre secret key AWS | ✅ Masked |
| `AWS_DEFAULT_REGION` | `eu-west-3` | — |
| `TF_VAR_aws_key_pair` | `devops-lab-key` | — |

> **Masked** : la valeur n'apparaîtra jamais dans les logs du pipeline, même en cas d'erreur.
> **Ne pas cocher Protected** pour les variables AWS — elles doivent être disponibles sur les branches de feature, pas seulement sur `main`.

---

## Etape 6 — Pipeline CD en mode debug (jobs manuels)

### Pourquoi cette phase intermédiaire ?

Construire et déboguer un pipeline de déploiement directement via des Merge Requests est **très pénible** :
- Chaque test nécessite d'ouvrir une MR, attendre le pipeline, constater l'erreur, corriger, re-pousser
- Les erreurs sont fréquentes (variable manquante, chemin Terraform incorrect, credentials AWS...)
- On risque de créer des ressources AWS orphelines coûteuses si le destroy ne fonctionne pas

**L'astuce :** on commence par deux jobs **déclenchés manuellement** (`when: manual`), sans condition de MR. On peut les lancer à la demande depuis l'interface GitLab, autant de fois que nécessaire, jusqu'à ce que tout fonctionne.

```text
push sur n'importe quelle branche  →  pipeline avec jobs manuels disponibles
                                       ↓
                              [▶ terraform-deploy]   (clic pour déployer)
                              [▶ terraform-destroy]  (clic pour détruire)
```

Cette approche nous permet de :
- Tester le `apply` et le `destroy` indépendamment
- Corriger les erreurs sans toucher aux MR
- Garder le pipeline `build → test → audit` commenté pour aller vite

---

## Etape 4 — Adapter `.gitlab-ci.yml`

### Stratégie : commenter les stages existants temporairement

Pour aller plus vite pendant le débogage, on peut **commenter** les stages `build`, `test` et `audit` et ne garder que les jobs Terraform. Cela évite d'attendre 2-3 minutes de CI à chaque push pour tester uniquement le déploiement.

Modifier `.gitlab-ci.yml` :

```yaml
# =============================================
# STAGES — commenter les stages CI pendant le
# débogage Terraform, les remettre ensuite
# =============================================
stages:
  # - build   # décommenter quand Terraform est OK
  # - test    # décommenter quand Terraform est OK
  # - audit   # décommenter quand Terraform est OK
  - deploy
  - destroy

# =============================================
# CI — commenté temporairement
# =============================================
# build-app:
#   stage: build
#   image: node:18
#   tags: [docker]
#   script:
#     - npm install
#
# unit-test-job:
#   stage: test
#   image: node:18
#   tags: [docker]
#   script:
#     - npm run test

# =============================================
# CD — jobs Terraform en mode manuel (debug)
# =============================================

# Ce job crée l'environnement AWS (EC2 + IP + Security Group)
terraform-deploy:
  stage: deploy
  image:
    name: hashicorp/terraform:latest
    entrypoint: [""]
  tags:
    - docker
  variables:
    # Nom de l'environnement basé sur la branche courante
    # CI_COMMIT_REF_SLUG : version "slug" du nom de branche
    # (ex: "feature/mon-bug" devient "feature-mon-bug")
    TF_VAR_env_name: "$CI_COMMIT_REF_SLUG"
  before_script:
    # Se placer dans le dossier Terraform
    - cd ops/terraform
    # Initialiser Terraform : télécharge le provider AWS + configure le backend S3
    - terraform init
  script:
    # Afficher ce que Terraform va créer (sans créer)
    - terraform plan -out=tfplan
    # Appliquer le plan : créer les ressources AWS
    - terraform apply -auto-approve tfplan
    # Afficher l'URL de l'application déployée
    - terraform output app_url
  when: manual   # job déclenché manuellement depuis l'interface GitLab
  allow_failure: false

# Ce job détruit tout ce que terraform-deploy a créé
terraform-destroy:
  stage: destroy
  image:
    name: hashicorp/terraform:latest
    entrypoint: [""]
  tags:
    - docker
  variables:
    TF_VAR_env_name: "$CI_COMMIT_REF_SLUG"
  before_script:
    - cd ops/terraform
    - terraform init
  script:
    # Détruire toutes les ressources gérées par ce tfstate
    - terraform destroy -auto-approve
  when: manual   # déclenché manuellement
  allow_failure: false
```

> **`-auto-approve`** : sans cette option, Terraform demande une confirmation interactive (`yes/no`), ce qui est impossible dans un pipeline non-interactif.

> **`CI_COMMIT_REF_SLUG`** : variable prédéfinie GitLab qui contient le nom de la branche en version "URL-safe" (minuscules, tirets à la place des caractères spéciaux). Pratique pour nommer des ressources AWS qui n'acceptent pas les `/` ou les majuscules.

### Comment lancer les jobs manuels ?

**Option A — via un push :**

1. Faire un `git push` (sur n'importe quelle branche)
2. Dans GitLab : **CI/CD > Pipelines** → ouvrir le pipeline déclenché
3. Cliquer sur le bouton **▶** à côté de `terraform-deploy` pour déployer
4. Une fois l'environnement testé, cliquer sur **▶** à côté de `terraform-destroy`

**Option B — déclencher un pipeline manuellement (sans push) :**

Dans GitLab : **CI/CD > Pipelines** → bouton **Run pipeline** en haut à droite → choisir la branche → **Run pipeline**.

> C'est utile quand on ne veut pas créer de commit juste pour tester : on déclenche le pipeline sur la branche courante sans modifier le code.

> **Important :** toujours détruire l'environnement après les tests. Une EC2 + Elastic IP laissées allumées coûtent de l'argent, même inutilisées.

### Vérifier que ça fonctionne

Après le job `terraform-deploy`, dans les logs du job GitLab, on doit voir quelque chose comme :

```text
Apply complete! Resources: 3 added, 0 changed, 0 destroyed.

Outputs:
app_url = "http://15.188.xxx.xxx"
```

Attendre 1-2 minutes (Apache démarre via `user_data` au boot), puis ouvrir l'URL dans un navigateur.

---

# PHASE 3 — Automatisation sur Merge Request

Une fois que `terraform-deploy` et `terraform-destroy` fonctionnent manuellement, on peut **automatiser** le déclenchement sur les événements de MR.

## Comprendre les Merge Requests (MR)

> Cette section est fondamentale — c'est le cœur du workflow GitLab et la base du CD automatisé.

### Qu'est-ce qu'une Merge Request ?

Jusqu'ici, on a toujours travaillé directement sur la branche `main`. En équipe et en entreprise, cette pratique est **risquée** : un bug poussé sur `main` impacte tout le monde immédiatement.

Le workflow standard est :

```text
main (branche stable)
  │
  ├─── feature/ma-fonctionnalite  ← votre branche de travail
  │         │
  │         ├── commit A
  │         ├── commit B
  │         └── commit C
  │
  └── (Merge Request) ─── validation ─── fusion dans main
```

1. On crée une **branche** pour chaque fonctionnalité ou correction
2. On travaille sur cette branche (commits, push)
3. Quand c'est prêt, on ouvre une **Merge Request** : c'est une demande de fusionner la branche dans `main`
4. L'équipe peut **relire le code** (code review), **faire tourner des tests** automatiques
5. Une fois approuvée, la branche est **fusionnée** (merge) dans `main` et **supprimée**

### Pourquoi c'est important pour le CD ?

GitLab peut **détecter l'ouverture d'une MR** et déclencher des jobs spécifiques. C'est ce qui permet :

- **À l'ouverture de la MR** → `terraform apply` → un environnement de test est créé
- **À chaque push sur la branche** → le pipeline se relance → l'environnement est mis à jour
- **À la fermeture/fusion de la MR** → `terraform destroy` → l'environnement est supprimé

```text
Ouvrir MR    →  pipeline "MR"  →  terraform apply   →  URL dans GitLab
Push commit  →  pipeline "MR"  →  terraform apply   →  environnement mis à jour
Merger MR    →  pipeline "MR"  →  terraform destroy →  ressources supprimées
```

---

## Etape 7 — Adapter le pipeline pour les MR

### Les `rules` GitLab CI

La clé de l'automatisation sur MR est la directive `rules` qui remplace `when: manual`. Elle permet de définir **dans quelles conditions** un job doit s'exécuter.

Variables GitLab utiles pour les règles :

| Variable | Valeur | Signification |
|---|---|---|
| `$CI_PIPELINE_SOURCE` | `merge_request_event` | Le pipeline est déclenché par une MR |
| `$CI_MERGE_REQUEST_EVENT_TYPE` | `merged_result` | La MR vient d'être mergée |
| `$CI_COMMIT_REF_NAME` | `main` | Le pipeline tourne sur la branche main |

### Pipeline final avec automatisation MR

Mettre à jour `.gitlab-ci.yml` avec la version complète :

```yaml
image: 'node:18'

cache:
  paths:
    - node_modules/

stages:
  - build
  - test
  - audit
  - deploy
  - destroy

# ============================================================
# CI — Build, Test, Audit (inchangés)
# ============================================================

build-app:
  stage: build
  tags: [docker]
  script:
    - npm install

unit-test-job:
  stage: test
  tags: [docker]
  script:
    - npm run test

npm-audit-job:
  stage: audit
  tags: [docker]
  script:
    - npm install npm-audit-html
    - npm audit --json | npm-audit-html --output npm-audit-report.html
  allow_failure: true
  artifacts:
    paths: [npm-audit-report.html]

# ============================================================
# CD — Deploy sur ouverture/mise à jour de MR
# ============================================================

terraform-deploy:
  stage: deploy
  image:
    name: hashicorp/terraform:latest
    entrypoint: [""]
  tags:
    - docker
  variables:
    TF_VAR_env_name: "$CI_COMMIT_REF_SLUG"
  environment:
    # Déclare un environnement GitLab dynamique lié à cette MR
    # GitLab affichera un bouton "View deployment" avec l'URL dans la MR
    name: "review/$CI_COMMIT_REF_SLUG"
    url: $DEPLOY_URL      # sera défini dans le script via dotenv
    on_stop: terraform-destroy   # job à appeler quand l'environnement est arrêté
    auto_stop_in: 1 day          # destruction automatique après 1 jour (sécurité)
  before_script:
    - cd ops/terraform
    - terraform init
  script:
    - terraform plan -out=tfplan
    - terraform apply -auto-approve tfplan
    # Récupérer l'IP et construire l'URL
    - export APP_IP=$(terraform output -raw public_ip)
    - export APP_URL="http://$APP_IP"
    - echo "Application déployée sur $APP_URL"
    # Écrire l'URL dans un fichier dotenv pour que GitLab la lise
    # et mette à jour le bouton "View deployment" dans la MR
    - echo "DEPLOY_URL=$APP_URL" >> ../../deploy.env
  artifacts:
    reports:
      dotenv: deploy.env    # GitLab lit ce fichier pour récupérer DEPLOY_URL
  rules:
    # Déclencher uniquement quand une MR est ouverte
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'

# ============================================================
# CD — Destroy quand la MR est fermée ou mergée
# ============================================================

terraform-destroy:
  stage: destroy
  image:
    name: hashicorp/terraform:latest
    entrypoint: [""]
  tags:
    - docker
  variables:
    TF_VAR_env_name: "$CI_COMMIT_REF_SLUG"
  environment:
    name: "review/$CI_COMMIT_REF_SLUG"
    action: stop    # signale à GitLab que ce job "arrête" l'environnement
  before_script:
    - cd ops/terraform
    - terraform init
  script:
    - terraform destroy -auto-approve
  rules:
    # Déclencher quand l'environnement GitLab est arrêté manuellement
    # OU quand la MR est mergée/fermée
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'
      when: manual
```

> **`environment`** : cette directive GitLab associe le job à un **environnement suivi** dans GitLab (visible dans **Deployments > Environments**). GitLab affiche alors un bouton "View deployment" directement dans la MR, avec l'URL de l'application.

> **`dotenv` artifact** : le fichier `deploy.env` contient `DEPLOY_URL=http://xxx.xxx.xxx.xxx`. GitLab le lit après le job et injecte `DEPLOY_URL` dans la définition de l'environnement — c'est ainsi que l'URL dynamique apparaît dans le bouton.

> **`auto_stop_in: 1 day`** : filet de sécurité. Si on oublie de fermer une MR, GitLab déclenchera automatiquement `terraform-destroy` après 24h. Évite des coûts AWS oubliés.

> **`on_stop: terraform-destroy`** : indique à GitLab quel job appeler quand on clique sur "Stop environment" dans l'interface, ou quand la MR est fermée.

---

# PHASE 4 — Scénario final : le workflow complet

Maintenant que tout est en place, voici le scénario à jouer pour voir la magie opérer.

## Scénario — Modifier l'application et déployer via MR

### Etape A — Créer une nouvelle branche

```bash
# S'assurer d'être à jour sur main
git checkout main
git pull

# Créer et basculer sur une nouvelle branche
git checkout -b feature/update-ui
```

> **`git checkout -b`** : crée une nouvelle branche ET bascule dessus en une seule commande.
> Le nom de la branche `feature/update-ui` donnera l'environnement `feature-update-ui` (slug).

### Etape B — Modifier `index.html`

Ouvrir `index.html` et modifier quelque chose de visible : le titre, la couleur d'un bouton, ajouter un texte... Quelque chose qui permettra de confirmer visuellement que c'est bien cette version qui est déployée.

### Etape C — Commiter et pousser la branche

```bash
git add index.html
git commit -m ":sparkles: update UI for feature/update-ui"
git push -u origin feature/update-ui
```

> **`-u origin feature/update-ui`** : la première fois qu'on pousse une nouvelle branche, il faut indiquer la destination (`origin` = GitLab, `feature/update-ui` = nom de la branche distante). Les push suivants sur cette branche n'auront besoin que de `git push`.

### Etape D — Créer la Merge Request dans GitLab

Dans GitLab, après le push, une bannière apparaît en haut de la page du projet :

**"You pushed to feature/update-ui — Create merge request"**

Cliquer dessus, puis :

- **Title** : décrire le changement (ex: "Update UI colors")
- **Description** : expliquer pourquoi (optionnel pour ce lab)
- **Source branch** : `feature/update-ui` → **Target branch** : `main`
- Cliquer sur **Create merge request**

### Etape E — Observer le pipeline se déclencher

Dès la création de la MR, GitLab détecte l'événement `merge_request_event` et déclenche le pipeline. Dans la MR, un bloc CI/CD apparaît avec l'état des jobs.

Le job `terraform-deploy` démarre automatiquement. Suivre sa progression dans les logs.

À la fin du job, dans la section **Deployments** de la MR (ou dans **Deployments > Environments** du projet) :

```text
review/feature-update-ui    🟢 Active    [View deployment ↗]
```

Cliquer sur **View deployment** → l'application s'ouvre dans le navigateur avec vos modifications.

> **Premier démarrage :** l'EC2 met 1-2 minutes à démarrer complètement et Apache à être opérationnel. Si l'URL ne répond pas immédiatement, attendre et réessayer.

### Etape F — Itérer (modifier et re-pousser)

Modifier à nouveau `index.html`, puis :

```bash
git add index.html
git commit -m ":pencil: another UI update"
git push
```

Le pipeline se relance automatiquement sur la MR. `terraform apply` tourne à nouveau et met à jour l'EC2 (ici via `user_data` au redémarrage — dans un vrai projet, on ferait plutôt un `rsync` ou un redéploiement applicatif sans recréer l'EC2).

### Etape G — Merger la MR et vérifier le destroy

Une fois satisfait du résultat :

1. Dans la MR, cliquer sur **Merge** (ou **Approve** puis **Merge** selon la configuration)
2. Le pipeline se relance une dernière fois
3. Le job `terraform-destroy` s'exécute automatiquement
4. Dans **Deployments > Environments**, l'environnement `review/feature-update-ui` passe en statut **Stopped**
5. L'URL n'est plus accessible (l'EC2 est détruite)

---

## Recap — Ce qu'on a mis en place

```text
Commit sur feature/*
  │
  └── MR ouverte
        │
        ├── Pipeline CI  :  build → test → audit
        │
        └── Pipeline CD  :  terraform apply
                                │
                                └── Environnement AWS créé
                                      → URL dans GitLab (bouton View deployment)
                                      → auto-destroy après 1 jour

MR mergée / fermée
  └── terraform destroy → ressources AWS supprimées → coûts à zéro
```

### Ce qui se passe côté AWS (et ce que ça coûte)

Chaque environnement crée :
- **1 EC2 t2.micro** : ~0.012$/heure (inclus free tier la 1ère année)
- **1 Elastic IP** : gratuite si attachée à une EC2 active, ~0.005$/heure si orpheline
- **1 Security Group** : gratuit

> **Leçon DevOps :** une MR ouverte pendant 8h de travail = ~0.10$. Dix développeurs avec des MR ouvertes pendant une semaine sans destroy = quelques dizaines de dollars. Les environnements éphémères automatiquement détruits sont une bonne pratique autant pour la sécurité que pour les coûts.

---

## Bonus — Aller plus loin

### Ajouter Ansible pour la configuration

Terraform crée l'infrastructure, **Ansible configure le serveur**. Une division claire des responsabilités :

```yaml
terraform-deploy:
  script:
    - terraform apply -auto-approve
    # Récupérer l'IP
    - export APP_IP=$(terraform output -raw public_ip)
    # Attendre que SSH soit disponible sur l'EC2
    - sleep 30
    # Lancer Ansible pour déployer l'application
    - ansible-playbook -i "$APP_IP," ops/ansible/deploy.yml \
        --private-key $SSH_PRIVATE_KEY \
        --user ec2-user
```

### Ajouter un Quality Gate

Ne déployer que si tous les jobs CI passent :

```yaml
terraform-deploy:
  needs:
    - job: build-app
    - job: unit-test-job
  rules:
    - if: $CI_PIPELINE_SOURCE == 'merge_request_event'
```

> **`needs`** : liste les jobs dont ce job dépend. `terraform-deploy` ne démarrera que si `build-app` et `unit-test-job` ont réussi.

### Terraform Workspaces (gestion multi-environnements avancée)

Pour gérer plusieurs MR simultanées sans conflit de `tfstate`, on peut utiliser les **Terraform Workspaces** — un `tfstate` par workspace, donc par environnement :

```bash
terraform workspace new $CI_COMMIT_REF_SLUG
terraform workspace select $CI_COMMIT_REF_SLUG
terraform apply -auto-approve
```

Cela permet à plusieurs MR d'exister en parallèle sans que leurs ressources AWS n'entrent en conflit.
