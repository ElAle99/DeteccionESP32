INSERT INTO edificios(id,nombre,descripcion,capacidad,demostrativo) VALUES
 ('ED-A','Edificio A · Académico','Zona norte del campus',120,true),
 ('ED-B','Biblioteca','Zona central del campus',60,true)
ON CONFLICT DO NOTHING;

INSERT INTO accesos(id,edificio_id,nombre,ubicacion) VALUES
 ('PUERTA-001','ED-A','Entrada principal','Vestíbulo, planta baja'),
 ('PUERTA-002','ED-A','Acceso lateral','Pasillo este, planta baja'),
 ('PUERTA-003','ED-B','Acceso biblioteca','Vestíbulo de biblioteca')
ON CONFLICT DO NOTHING;
