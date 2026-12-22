ALTER TABLE `tasks` ADD `parent_id` text REFERENCES tasks(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `tasks_parent_idx` ON `tasks` (`parent_id`);