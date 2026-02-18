output "public_ip" {
  description = "Adresse IP publique de l'instance EC2"
  value       = aws_eip.web.public_ip
}

output "app_url" {
  description = "URL de l'application déployée"
  value       = "http://${aws_eip.web.public_ip}"
}
