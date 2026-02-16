# devops-lab


## Getting started

Cloner en local
```
git clone ...
```

Récupérer les mises à jour:

```
git pull
```

## Start the lab

Base config in ./compose.yml

```
docker compose up -d
```

Pour récupérer le mdp gitlab 
```
docker exec -it gitlab grep 'Password:' /etc/gitlab/initial_root_password
```

Se connecter sur localhost:8080 avec le user "root" et le mdp récupéré.