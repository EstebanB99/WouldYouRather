CREATE TABLE IF NOT EXISTS questions (
  id INT NOT NULL AUTO_INCREMENT,
  option_a VARCHAR(255) NOT NULL,
  option_b VARCHAR(255) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id CHAR(36) NOT NULL,
  day DATE NOT NULL,
  submitted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_sessions_day (day)
);

CREATE TABLE IF NOT EXISTS question_stats (
  day DATE NOT NULL,
  question_id INT NOT NULL,
  count_a BIGINT UNSIGNED NOT NULL DEFAULT 0,
  count_b BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (day, question_id),
  CONSTRAINT fk_question_stats_question
    FOREIGN KEY (question_id) REFERENCES questions (id)
);

INSERT IGNORE INTO questions (id, option_a, option_b) VALUES
  (1, 'Understand every animal', 'Speak every human language'),
  (2, 'Explore a rainforest canopy', 'Dive through a coral reef'),
  (3, 'Run as fast as a cheetah', 'Swim as fast as a dolphin'),
  (4, 'Raise a rescued elephant', 'Raise a rescued sea turtle'),
  (5, 'Live in a redwood forest', 'Live on an Arctic tundra'),
  (6, 'Restore a wild prairie', 'Bring a damaged wetland back to life'),
  (7, 'Watch a wolf pack at sunrise', 'Watch whales beneath the waves');
