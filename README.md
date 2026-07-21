# devops-lab

## Les TP

| TP | Sujet |
|---|---|
| [1-BASE-PIPELINE.md](1-BASE-PIPELINE.md) | Mise en place d'un pipeline CI/CD GitLab sur un projet JS |
| [2-SAST.md](2-SAST.md) | Analyse de sécurité : Trivy, OSV-Scanner |
| [2.5-BONUS-E2E.md](2.5-BONUS-E2E.md) | 🎁 *Bonus* — Tests End-to-End avec Cypress |
| [3-CD-ENVIRONMENTS.md](3-CD-ENVIRONMENTS.md) | Déploiement continu : environnements à la demande sur AWS (Terraform) |
| [3.5-CD-SSH-SERVER.md](3.5-CD-SSH-SERVER.md) | Déploiement sur un serveur existant via SSH (variables masquées/protégées) |
| [4-CD-CONTAINERS.md](4-CD-CONTAINERS.md) | Conteneurisation : Docker, registry, déploiement de conteneurs |
| [5-K8S-INTRO.md](5-K8S-INTRO.md) | Introduction à Kubernetes |
| [6-K8S-INTRO-ARGO.md](6-K8S-INTRO-ARGO.md) | GitOps avec ArgoCD |
| [7-K8S-INTRO-OBS.md](7-K8S-INTRO-OBS.md) | Observabilité : Loki, Promtail, Prometheus, Grafana |

## Getting started

Cloner en local
```text
git clone ...
```

Récupérer les mises à jour:

```text
git pull
```

## Start the lab

Base config in ./compose.yml

```text
docker compose up -d
```

Pour récupérer le mdp gitlab 
```text
docker exec -it gitlab grep 'Password:' /etc/gitlab/initial_root_password
```

Se connecter sur localhost:8080 avec le user "root" et le mdp récupéré.

## Lab Runners

Start the first shell runner

```text
docker compose up -d gitlab-runner-shell
``` 

Register the runner on gitlab

```text
docker exec -it gitlab-runner-shell bash
``` 

in the bash terminal type the gitlab register  command  like
 

```text
gitlab-runner register  --url http://gitlab.local  --token glrt-MuDZB8MemysO3HUljGmCT286MQpwOjEKdDozCnU6MQ8.01.171bhi8ph
```
