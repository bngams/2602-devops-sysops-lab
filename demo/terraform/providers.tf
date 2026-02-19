# --- Provider AWS ---
# Indique à Terraform quel fournisseur cloud utiliser.
# Les credentials AWS (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
# sont lus automatiquement depuis les variables d'environnement du système.
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.32.1"
    }
  }
  # Pas de backend distant pour l'instant — le tfstate sera créé localement.
  # On ajoutera le backend S3 à l'étape 4.
}

# Configuration du provider AWS avec les variables d'environnement.
provider "aws" {
  region     = var.aws_region
  access_key = var.aws_access_key
  secret_key = var.aws_secret_key
}