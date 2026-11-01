-- Imagens institucionais editáveis pela administração (vazias usam a imagem provisória do site)
insert into public.settings (key, value, is_public, description) values
  ('home.hero_image', '""', true, 'URL da fotografia principal da home'),
  ('home.about_image', '""', true, 'URL da fotografia da seção Sobre');
