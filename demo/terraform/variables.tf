variable "aws_region" {
  description = "Région AWS cible"
  type        = string
  default     = "eu-west-3"
}

variable "aws_access_key" {
    description = "The AWS access key."
    type        = string
}

variable "aws_secret_key" {
    description = "The AWS secret access key."
    type        = string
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
