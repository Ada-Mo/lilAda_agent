#include "MotionController.h"

#include "MotorDriver.h"

namespace MotionController {

constexpr int DEFAULT_FORWARD_SPEED = 150;
constexpr int DEFAULT_TURN_SPEED = 120;

constexpr unsigned long EXPLORE_STOP_1_MS = 2000;
constexpr unsigned long EXPLORE_LEFT_MS = 300;
constexpr unsigned long EXPLORE_STOP_2_MS = 1000;
constexpr unsigned long EXPLORE_RIGHT_MS = 500;
constexpr unsigned long EXPLORE_STOP_3_MS = 1000;
constexpr unsigned long EXPLORE_FORWARD_MS = 500;

RobotState currentState = STOP;
int forwardSpeed = DEFAULT_FORWARD_SPEED;
int turnSpeed = DEFAULT_TURN_SPEED;
bool timedMotionActive = false;
unsigned long motionStopAtMs = 0;
bool finishedPending = false;
RobotState finishedState = STOP;

int exploreStep = 0;
unsigned long exploreStepStartedAt = 0;

int clampSpeed(int speed) {
  if (speed < 0) {
    return 0;
  }
  if (speed > 255) {
    return 255;
  }
  return speed;
}

void printCurrentState() {
  Serial.print("Current State: ");
  Serial.println(stateName(currentState));
}

void resetExplore() {
  exploreStep = 0;
  exploreStepStartedAt = 0;
}

bool deadlineReached(unsigned long now, unsigned long deadline) {
  return static_cast<long>(now - deadline) >= 0;
}

bool startTimedMotion(RobotState state, int speed, unsigned long durationMs) {
  if (durationMs == 0) {
    return false;
  }

  stopRobot();
  currentState = state;
  resetExplore();
  finishedPending = false;

  if (state == LEFT || state == RIGHT) {
    turnSpeed = clampSpeed(speed);
  } else {
    forwardSpeed = clampSpeed(speed);
  }

  timedMotionActive = true;
  motionStopAtMs = millis() + durationMs;
  printCurrentState();
  update();
  return true;
}

void startExploreStep(int step) {
  exploreStep = step;
  exploreStepStartedAt = millis();

  switch (exploreStep) {
    case 0:
      stopRobot();
      break;
    case 1:
      turnLeft();
      break;
    case 2:
      stopRobot();
      break;
    case 3:
      turnRight();
      break;
    case 4:
      stopRobot();
      break;
    case 5:
      moveForward();
      break;
    default:
      stopRobot();
      break;
  }
}

unsigned long exploreStepDuration(int step) {
  switch (step) {
    case 0:
      return EXPLORE_STOP_1_MS;
    case 1:
      return EXPLORE_LEFT_MS;
    case 2:
      return EXPLORE_STOP_2_MS;
    case 3:
      return EXPLORE_RIGHT_MS;
    case 4:
      return EXPLORE_STOP_3_MS;
    case 5:
      return EXPLORE_FORWARD_MS;
    default:
      return 0;
  }
}

void begin() {
  stopRobot();
  resetExplore();
}

void update() {
  if (timedMotionActive && deadlineReached(millis(), motionStopAtMs)) {
    const RobotState completedState = currentState;
    stopRobot();
    currentState = STOP;
    timedMotionActive = false;
    motionStopAtMs = 0;
    finishedState = completedState;
    finishedPending = true;
    printCurrentState();
    return;
  }

  switch (currentState) {
    case STOP:
      stopRobot();
      break;
    case FORWARD:
      moveForward();
      break;
    case BACKWARD:
      moveBackward();
      break;
    case LEFT:
      turnLeft();
      break;
    case RIGHT:
      turnRight();
      break;
    case IDLE_EXPLORE:
      idleExplore();
      break;
  }
}

void setState(RobotState state) {
  if (currentState == state) {
    return;
  }

  stopRobot();
  currentState = state;
  timedMotionActive = false;
  motionStopAtMs = 0;
  resetExplore();
  printCurrentState();
}

RobotState getState() {
  return currentState;
}

const char* stateName(RobotState state) {
  switch (state) {
    case STOP:
      return "STOP";
    case FORWARD:
      return "FORWARD";
    case BACKWARD:
      return "BACKWARD";
    case LEFT:
      return "LEFT";
    case RIGHT:
      return "RIGHT";
    case IDLE_EXPLORE:
      return "IDLE_EXPLORE";
    default:
      return "UNKNOWN";
  }
}

void setSpeed(int speed) {
  MotorDriver::setSpeed(speed);
}

void setForwardSpeed(int speed) {
  forwardSpeed = clampSpeed(speed);
}

void setTurnSpeed(int speed) {
  turnSpeed = clampSpeed(speed);
}

bool moveForward(int speed, unsigned long durationMs) {
  return startTimedMotion(FORWARD, speed, durationMs);
}

bool moveBackward(int speed, unsigned long durationMs) {
  return startTimedMotion(BACKWARD, speed, durationMs);
}

bool rotateLeft(int speed, unsigned long durationMs) {
  return startTimedMotion(LEFT, speed, durationMs);
}

bool rotateRight(int speed, unsigned long durationMs) {
  return startTimedMotion(RIGHT, speed, durationMs);
}

void stop() {
  stopRobot();
  currentState = STOP;
  timedMotionActive = false;
  motionStopAtMs = 0;
  finishedPending = false;
  resetExplore();
}

bool consumeFinished(RobotState* completedState) {
  if (!finishedPending) {
    return false;
  }

  if (completedState != nullptr) {
    *completedState = finishedState;
  }
  finishedPending = false;
  return true;
}

void moveForward() {
  MotorDriver::setSpeed(forwardSpeed);
  MotorDriver::leftForward();
  MotorDriver::rightForward();
}

void moveBackward() {
  MotorDriver::setSpeed(forwardSpeed);
  MotorDriver::leftBackward();
  MotorDriver::rightBackward();
}

void turnLeft() {
  MotorDriver::setSpeed(turnSpeed);
  MotorDriver::leftBackward();
  MotorDriver::rightForward();
}

void turnRight() {
  MotorDriver::setSpeed(turnSpeed);
  MotorDriver::leftForward();
  MotorDriver::rightBackward();
}

void stopRobot() {
  MotorDriver::stopAll();
}

void idleExplore() {
  if (exploreStepStartedAt == 0) {
    startExploreStep(0);
    return;
  }

  const unsigned long elapsed = millis() - exploreStepStartedAt;
  if (elapsed < exploreStepDuration(exploreStep)) {
    return;
  }

  int nextStep = exploreStep + 1;
  if (nextStep > 5) {
    nextStep = 0;
  }
  startExploreStep(nextStep);
}

}
