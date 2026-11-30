
INSERT INTO roles VALUES ('administrador','Administrador'),('operador','Operador'),('consultor','Consultor') ON CONFLICT DO NOTHING;
INSERT INTO modulos VALUES ('monitoreo'),('edificios'),('accesos'),('dispositivos'),('historial'),('estadisticas'),('alertas'),('reportes'),('usuarios'),('auditoria'),('vision') ON CONFLICT DO NOTHING;
INSERT INTO permisos SELECT 'administrador',id,true FROM modulos ON CONFLICT DO NOTHING;
INSERT INTO permisos VALUES ('operador','monitoreo',false),('operador','dispositivos',false),('operador','historial',false),('operador','alertas',true),('consultor','monitoreo',false),('consultor','estadisticas',false),('consultor','reportes',false) ON CONFLICT DO NOTHING;

