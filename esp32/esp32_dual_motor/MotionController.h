#pragma once

#include <Arduino.h>

enum RobotState {
  STOP,
  FORWARD,
  BACKWARD,
  LEFT,
  RIGHT,
  IDLE_EXPLORE
};

namespace MotionController {

void begin();
void update();

void setState(RobotState state);
RobotState getState();
const char* stateName(RobotState state);

void setSpeed(int speed);
void setForwardSpeed(int speed);
void setTurnSpeed(int speed);

bool moveForward(int speed, unsigned long durationMs);
bool moveBackward(int speed, unsigned long durationMs);
bool rotateLeft(int speed, unsigned long durationMs);
bool rotateRight(int speed, unsigned long durationMs);
void stop();
bool consumeFinished(RobotState* finishedState);

void moveForward();
void moveBackward();
void turnLeft();
void turnRight();
void stopRobot();
void idleExplore();

}
