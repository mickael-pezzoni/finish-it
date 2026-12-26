CREATE TABLE `task_prs` (
	`task_id` text NOT NULL,
	`url` text NOT NULL,
	`title` text,
	`state` text,
	`head` text,
	`base` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`task_id`, `url`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_prs_url_idx` ON `task_prs` (`url`);