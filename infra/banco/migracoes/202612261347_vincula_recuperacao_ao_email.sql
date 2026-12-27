-- Links anteriores à mudança não têm endereço comprovado e deixam de valer.
ALTER TABLE identity.password_recovery
  ADD COLUMN address_hash text CHECK (address_hash IS NULL OR length(address_hash) = 43);
