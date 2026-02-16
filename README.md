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

## Lab Runners

Start the first shell runner

```
docker compose up -d gitlab-runner-shell
``` 

Register the runner on gitlab

```
docker exec -it gitlab-runner-shell bash
``` 

in the bash terminal type the gitlab register  command  like
 

```
gitlab-runner register  --url http://gitlab.local  --token glrt-MuDZB8MemysO3HUljGmCT286MQpwOjEKdDozCnU6MQ8.01.171bhi8ph
```
