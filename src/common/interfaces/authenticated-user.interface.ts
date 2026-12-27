import { Role } from '@prisma/client';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive?: boolean;
  roles?: string[];
  permissions?: string[];
}
