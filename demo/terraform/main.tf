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
